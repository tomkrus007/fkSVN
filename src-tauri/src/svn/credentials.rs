use super::executor::SvnError;
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{OnceLock, RwLock};
use tauri::Url;

#[derive(Clone, Debug)]
pub(super) struct Credential {
    pub(super) server: String,
    pub(super) username: String,
    pub(super) password: String,
    pub(super) remembered: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct CredentialInfo {
    pub server: String,
    pub username: String,
    #[serde(default)]
    pub remembered: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SavedConnectionInfo {
    pub url: String,
    pub server: String,
    pub username: String,
}

#[derive(Debug, Clone)]
struct SavedConnection {
    url: String,
    server: String,
    username: String,
}

#[derive(Debug, Serialize, Deserialize)]
struct RememberedFile {
    #[serde(default)]
    version: u32,
    #[serde(default)]
    connections: Vec<StoredCredential>,
}

#[derive(Debug, Serialize, Deserialize)]
struct StoredCredential {
    #[serde(default)]
    url: String,
    server: String,
    username: String,
    password: String,
}

const REMEMBERED_FILE_NAME: &str = "svn-remembered-connections.json";
static CREDENTIALS: OnceLock<RwLock<Vec<Credential>>> = OnceLock::new();
static SAVED_CONNECTIONS: OnceLock<RwLock<Vec<SavedConnection>>> = OnceLock::new();
static STORAGE_PATH: OnceLock<PathBuf> = OnceLock::new();

fn credential_store() -> &'static RwLock<Vec<Credential>> {
    CREDENTIALS.get_or_init(|| RwLock::new(Vec::new()))
}

fn saved_connection_store() -> &'static RwLock<Vec<SavedConnection>> {
    SAVED_CONNECTIONS.get_or_init(|| RwLock::new(Vec::new()))
}

fn invalid(message: &str) -> SvnError {
    SvnError::InvalidArguments(message.to_string())
}

fn validate_username(username: &str) -> Result<String, SvnError> {
    if username.chars().any(|c| matches!(c, '\r' | '\n' | '\0')) {
        return Err(invalid("SVN 用户名不能包含控制字符"));
    }
    let trimmed = username.trim();
    if trimmed.is_empty() {
        return Err(invalid("SVN 用户名不能为空"));
    }
    Ok(trimmed.to_string())
}

fn validate_password(password: &str) -> Result<(), SvnError> {
    if password.is_empty() || password.chars().any(|c| matches!(c, '\r' | '\n' | '\0')) {
        return Err(invalid("SVN 密码不能为空或包含控制字符"));
    }
    Ok(())
}

fn default_port(scheme: &str) -> Option<u16> {
    match scheme {
        "http" => Some(80),
        "https" => Some(443),
        "svn" => Some(3690),
        _ => None,
    }
}

/// Canonical server key: `scheme://host[:port]`.
///
/// The scheme and host are lowercase, IPv6 hosts keep brackets, default ports
/// are omitted, and userinfo/path/query/fragment are discarded. Only `http`,
/// `https` and `svn` are supported. URLs embedding a password are rejected.
pub(super) fn normalize_server_key(server: &str) -> Result<String, SvnError> {
    if server.chars().any(char::is_control) {
        return Err(invalid("服务器地址不能包含控制字符"));
    }
    let trimmed = server.trim();
    if trimmed.is_empty() {
        return Err(invalid("服务器地址不能为空"));
    }
    let url = Url::parse(trimmed).map_err(|_| invalid("无效的服务器地址"))?;
    let scheme = url.scheme();
    let Some(default) = default_port(scheme) else {
        return Err(invalid("仅支持 http、https 或 svn 服务器地址"));
    };
    if url.password().is_some() {
        return Err(invalid("服务器地址不能包含密码"));
    }
    let host = url
        .host_str()
        .filter(|host| !host.is_empty())
        .ok_or_else(|| invalid("服务器地址缺少主机名"))?
        .to_ascii_lowercase();
    // url::Url serializes IPv6 hosts with brackets, but keep the key correct
    // even if a future parser returns the bare address.
    let host = if host.contains(':') && !(host.starts_with('[') && host.ends_with(']')) {
        format!("[{host}]")
    } else {
        host
    };
    Ok(match url.port() {
        Some(port) if port != default => format!("{scheme}://{host}:{port}"),
        _ => format!("{scheme}://{host}"),
    })
}

fn hex_value(byte: u8) -> Option<u8> {
    match byte {
        b'0'..=b'9' => Some(byte - b'0'),
        b'a'..=b'f' => Some(byte - b'a' + 10),
        b'A'..=b'F' => Some(byte - b'A' + 10),
        _ => None,
    }
}

fn percent_decode(value: &str) -> String {
    let bytes = value.as_bytes();
    let mut decoded = Vec::with_capacity(bytes.len());
    let mut index = 0;
    while index < bytes.len() {
        if bytes[index] == b'%' && index + 2 < bytes.len() {
            if let (Some(high), Some(low)) =
                (hex_value(bytes[index + 1]), hex_value(bytes[index + 2]))
            {
                decoded.push(high * 16 + low);
                index += 3;
                continue;
            }
        }
        decoded.push(bytes[index]);
        index += 1;
    }
    String::from_utf8_lossy(&decoded).into_owned()
}

struct TargetUrl {
    server: String,
    username: Option<String>,
}

fn parse_target_url(value: &str) -> Option<TargetUrl> {
    if value.chars().any(char::is_control) {
        return None;
    }
    let trimmed = value.trim();
    if trimmed.is_empty() {
        return None;
    }
    let url = Url::parse(trimmed).ok()?;
    if !matches!(url.scheme(), "http" | "https" | "svn") || url.password().is_some() {
        return None;
    }
    if url.host_str().is_none_or(str::is_empty) {
        return None;
    }
    let server = normalize_server_key(trimmed).ok()?;
    let username = if url.username().is_empty() {
        None
    } else {
        let decoded = percent_decode(url.username());
        (!decoded.is_empty()).then_some(decoded)
    };
    Some(TargetUrl { server, username })
}

fn saved_url_with_username(url: &str, username: &str) -> Option<String> {
    let trimmed = url.trim().trim_end_matches('/');
    if trimmed.is_empty() {
        return None;
    }
    parse_target_url(trimmed)?;
    let mut parsed = Url::parse(trimmed).ok()?;
    if parsed.username().is_empty() {
        parsed.set_username(username).ok()?;
    }
    let mut value = parsed.to_string();
    if parsed.path() == "/" && parsed.query().is_none() && parsed.fragment().is_none() {
        value = value.trim_end_matches('/').to_string();
    }
    Some(value)
}

fn write_remembered_file(
    path: &Path,
    entries: &[Credential],
    connections: &[SavedConnection],
) -> Result<(), SvnError> {
    if let Some(parent) = path
        .parent()
        .filter(|parent| !parent.as_os_str().is_empty())
    {
        fs::create_dir_all(parent)
            .map_err(|error| SvnError::CommandFailed(format!("无法创建凭据存储目录：{error}")))?;
    }
    let payload = RememberedFile {
        version: 2,
        connections: connections
            .iter()
            .filter_map(|connection| {
                let credential = entries.iter().rev().find(|entry| {
                    entry.remembered
                        && entry.server == connection.server
                        && entry.username == connection.username
                })?;
                Some(StoredCredential {
                    url: connection.url.clone(),
                    server: connection.server.clone(),
                    username: connection.username.clone(),
                    password: credential.password.clone(),
                })
            })
            .collect(),
    };
    let bytes = serde_json::to_vec_pretty(&payload).map_err(|error| {
        SvnError::CommandFailed(format!("无法序列化已记住的 SVN 连接：{error}"))
    })?;
    let temporary = path.with_extension("json.tmp");
    #[cfg(unix)]
    {
        use std::io::Write;
        use std::os::unix::fs::{OpenOptionsExt, PermissionsExt};
        let mut file = fs::OpenOptions::new()
            .create(true)
            .write(true)
            .truncate(true)
            .mode(0o600)
            .open(&temporary)
            .map_err(|error| SvnError::CommandFailed(format!("无法写入 SVN 凭据文件：{error}")))?;
        file.write_all(&bytes)
            .map_err(|error| SvnError::CommandFailed(format!("无法写入 SVN 凭据文件：{error}")))?;
        let _ = file.sync_all();
        fs::set_permissions(&temporary, fs::Permissions::from_mode(0o600)).map_err(|error| {
            SvnError::CommandFailed(format!("无法设置 SVN 凭据文件权限：{error}"))
        })?;
    }
    #[cfg(not(unix))]
    {
        fs::write(&temporary, &bytes)
            .map_err(|error| SvnError::CommandFailed(format!("无法写入 SVN 凭据文件：{error}")))?;
    }
    #[cfg(windows)]
    {
        let _ = fs::remove_file(path);
    }
    fs::rename(&temporary, path)
        .map_err(|error| SvnError::CommandFailed(format!("无法保存 SVN 凭据文件：{error}")))?;
    Ok(())
}

fn load_remembered_file(path: &Path) -> Result<(Vec<Credential>, Vec<SavedConnection>), SvnError> {
    let bytes = match fs::read(path) {
        Ok(bytes) => bytes,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
            return Ok((Vec::new(), Vec::new()))
        }
        Err(error) => {
            return Err(SvnError::CommandFailed(format!(
                "无法读取已记住的 SVN 连接：{error}"
            )))
        }
    };
    let parsed: RememberedFile = serde_json::from_slice(&bytes)
        .map_err(|_| SvnError::CommandFailed("已记住的 SVN 连接文件格式无效".into()))?;
    let mut entries: Vec<Credential> = Vec::new();
    let mut connections: Vec<SavedConnection> = Vec::new();
    for stored in parsed.connections {
        let Ok(server) = normalize_server_key(&stored.server) else {
            continue;
        };
        let Ok(username) = validate_username(&stored.username) else {
            continue;
        };
        if validate_password(&stored.password).is_err() {
            continue;
        }
        let raw_url = if stored.url.trim().is_empty() {
            server.clone()
        } else {
            stored.url.clone()
        };
        let Some(target) = parse_target_url(&raw_url) else {
            continue;
        };
        if target.server != server {
            continue;
        }
        if let Some(url_username) = &target.username {
            if url_username != &username {
                continue;
            }
        }
        let Some(url) = saved_url_with_username(&raw_url, &username) else {
            continue;
        };
        entries.retain(|entry| entry.server != server || entry.username != username);
        entries.push(Credential {
            server: server.clone(),
            username: username.clone(),
            password: stored.password,
            remembered: true,
        });
        connections.retain(|connection| connection.url != url || connection.username != username);
        connections.push(SavedConnection {
            url,
            server,
            username,
        });
    }
    Ok((entries, connections))
}

fn save_remembered_locked(
    entries: &[Credential],
    connections: &[SavedConnection],
) -> Result<(), SvnError> {
    if let Some(path) = STORAGE_PATH.get() {
        write_remembered_file(path, entries, connections)?;
    }
    Ok(())
}

/// Load remembered remote-repository connections from the app config directory.
/// Invalid entries are skipped; a corrupt file does not block startup.
pub fn initialize_remembered_credentials(config_dir: &Path) -> Result<(), SvnError> {
    let path = config_dir.join(REMEMBERED_FILE_NAME);
    let _ = STORAGE_PATH.set(path.clone());
    let (loaded_entries, loaded_connections) = load_remembered_file(&path)?;
    let mut entries = credential_store()
        .write()
        .map_err(|_| SvnError::CommandFailed("凭据存储锁已损坏".into()))?;
    for entry in loaded_entries {
        entries.retain(|existing| {
            existing.server != entry.server || existing.username != entry.username
        });
        entries.push(entry);
    }
    let mut connections = saved_connection_store()
        .write()
        .map_err(|_| SvnError::CommandFailed("连接列表锁已损坏".into()))?;
    for connection in loaded_connections {
        connections.retain(|existing| {
            existing.url != connection.url || existing.username != connection.username
        });
        connections.push(connection);
    }
    Ok(())
}

/// Store credentials for a normalized server key and account.
///
/// Replacing an existing `(server, username)` updates the password and moves
/// the entry to the newest position, making it the default for URLs that do
/// not specify a username. An existing remembered entry keeps its remembered
/// status; newly configured credentials stay session-only until a successful
/// repository connection is remembered.
pub fn configure_credentials(
    server: &str,
    username: String,
    password: String,
) -> Result<CredentialInfo, SvnError> {
    let server = normalize_server_key(server)?;
    let username = validate_username(&username)?;
    validate_password(&password)?;
    let mut entries = credential_store()
        .write()
        .map_err(|_| SvnError::CommandFailed("凭据存储锁已损坏".into()))?;
    let remembered = entries
        .iter()
        .any(|entry| entry.server == server && entry.username == username && entry.remembered);
    entries.retain(|entry| entry.server != server || entry.username != username);
    entries.push(Credential {
        server: server.clone(),
        username: username.clone(),
        password,
        remembered,
    });
    if remembered {
        let connections = saved_connection_store()
            .read()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        save_remembered_locked(&entries, &connections)?;
    }
    Ok(CredentialInfo {
        server,
        username,
        remembered,
    })
}

/// Return credential metadata without ever exposing passwords.
pub fn list_credentials() -> Vec<CredentialInfo> {
    let entries = credential_store()
        .read()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    entries
        .iter()
        .map(|entry| CredentialInfo {
            server: entry.server.clone(),
            username: entry.username.clone(),
            remembered: entry.remembered,
        })
        .collect()
}

/// Remember the successful repository connection in the persisted connection
/// list, mark its credential remembered, and persist both for the next run.
pub fn remember_connection(url: &str) -> Result<Option<SavedConnectionInfo>, SvnError> {
    let Some(target) = parse_target_url(url) else {
        return Ok(None);
    };
    let mut entries = credential_store()
        .write()
        .map_err(|_| SvnError::CommandFailed("凭据存储锁已损坏".into()))?;
    let Some(selected) = credentials_for(&entries, &[url.to_string()]) else {
        return Ok(None);
    };
    let Some(saved_url) = saved_url_with_username(url, &selected.username) else {
        return Ok(None);
    };
    let Some(index) = entries
        .iter()
        .rposition(|entry| entry.server == selected.server && entry.username == selected.username)
    else {
        return Ok(None);
    };
    entries[index].remembered = true;
    let mut connections = saved_connection_store()
        .write()
        .map_err(|_| SvnError::CommandFailed("连接列表锁已损坏".into()))?;
    connections.retain(|connection| {
        connection.url != saved_url || connection.username != selected.username
    });
    connections.push(SavedConnection {
        url: saved_url.clone(),
        server: target.server.clone(),
        username: selected.username.clone(),
    });
    save_remembered_locked(&entries, &connections)?;
    Ok(Some(SavedConnectionInfo {
        url: saved_url,
        server: target.server,
        username: selected.username,
    }))
}

pub fn list_saved_connections() -> Vec<SavedConnectionInfo> {
    let connections = saved_connection_store()
        .read()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    connections
        .iter()
        .map(|connection| SavedConnectionInfo {
            url: connection.url.clone(),
            server: connection.server.clone(),
            username: connection.username.clone(),
        })
        .collect()
}

pub fn remove_saved_connection(url: &str, username: &str) -> Result<(), SvnError> {
    let username = validate_username(username)?;
    let url = url.trim();
    let mut entries = credential_store()
        .write()
        .map_err(|_| SvnError::CommandFailed("凭据存储锁已损坏".into()))?;
    let mut connections = saved_connection_store()
        .write()
        .map_err(|_| SvnError::CommandFailed("连接列表锁已损坏".into()))?;
    let removed: Vec<SavedConnection> = connections
        .iter()
        .filter(|connection| connection.url == url && connection.username == username)
        .cloned()
        .collect();
    connections.retain(|connection| connection.url != url || connection.username != username);
    for connection in removed {
        let still_referenced = connections.iter().any(|remaining| {
            remaining.server == connection.server && remaining.username == connection.username
        });
        if !still_referenced {
            entries.retain(|entry| {
                entry.server != connection.server || entry.username != connection.username
            });
        }
    }
    save_remembered_locked(&entries, &connections)?;
    Ok(())
}

pub fn remove_credential(server: &str, username: &str) -> Result<(), SvnError> {
    let server = normalize_server_key(server)?;
    let username = validate_username(username)?;
    let mut entries = credential_store()
        .write()
        .map_err(|_| SvnError::CommandFailed("凭据存储锁已损坏".into()))?;
    entries.retain(|entry| entry.server != server || entry.username != username);
    let mut connections = saved_connection_store()
        .write()
        .map_err(|_| SvnError::CommandFailed("连接列表锁已损坏".into()))?;
    connections.retain(|connection| connection.server != server || connection.username != username);
    save_remembered_locked(&entries, &connections)?;
    Ok(())
}

pub(super) fn snapshot() -> Result<Vec<Credential>, SvnError> {
    credential_store()
        .read()
        .map(|entries| entries.clone())
        .map_err(|_| SvnError::CommandFailed("凭据存储锁已损坏".into()))
}

pub(super) fn mark_used(server: &str, username: &str) {
    if let Ok(mut entries) = credential_store().write() {
        if let Some(index) = entries
            .iter()
            .position(|entry| entry.server == server && entry.username == username)
        {
            let entry = entries.remove(index);
            entries.push(entry);
        }
    }
}

/// Select a single credential for all explicit target URLs.
///
/// All targets must share one canonical server key. A URL username (after
/// percent-decoding) requires an exact account match; a URL without a
/// username accepts that server's newest credential.
pub(super) fn credentials_for(entries: &[Credential], urls: &[String]) -> Option<Credential> {
    if urls.is_empty() || entries.is_empty() {
        return None;
    }
    let targets: Vec<TargetUrl> = urls
        .iter()
        .map(|url| parse_target_url(url))
        .collect::<Option<_>>()?;
    let server = &targets[0].server;
    if !targets.iter().all(|target| target.server == *server) {
        return None;
    }
    entries
        .iter()
        .rev()
        .find(|entry| {
            entry.server == *server
                && targets.iter().all(|target| {
                    target
                        .username
                        .as_ref()
                        .is_none_or(|username| username == &entry.username)
                })
        })
        .cloned()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn unique_server(scheme: &str, suffix: &str) -> String {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        format!(
            "{scheme}://unit-{}-{nanos}-{suffix}.invalid:8443",
            std::process::id()
        )
    }

    fn credential(server: &str, username: &str, password: &str) -> Credential {
        Credential {
            server: server.into(),
            username: username.into(),
            password: password.into(),
            remembered: false,
        }
    }

    #[test]
    fn normalizes_supported_schemes_ports_and_hosts() {
        assert_eq!(
            normalize_server_key("HTTP://Example.COM:80/svn/repo?x=1#frag").unwrap(),
            "http://example.com"
        );
        assert_eq!(
            normalize_server_key("https://user@Example.com:443/a/b").unwrap(),
            "https://example.com"
        );
        assert_eq!(
            normalize_server_key("svn://Example.COM:3690/repo").unwrap(),
            "svn://example.com"
        );
        assert_eq!(
            normalize_server_key("  svn://Host.Example:39691/path  ").unwrap(),
            "svn://host.example:39691"
        );
        assert_eq!(
            normalize_server_key("http://[2001:DB8::1]:8080/repo").unwrap(),
            "http://[2001:db8::1]:8080"
        );
        assert_eq!(
            normalize_server_key("svn://[::1]:3690/repo").unwrap(),
            "svn://[::1]"
        );
        assert_eq!(
            normalize_server_key("https://[::1]:8443").unwrap(),
            "https://[::1]:8443"
        );
        // Schemes are isolated even for the same host.
        assert_ne!(
            normalize_server_key("http://example.com").unwrap(),
            normalize_server_key("https://example.com").unwrap()
        );
        assert_ne!(
            normalize_server_key("http://example.com").unwrap(),
            normalize_server_key("svn://example.com").unwrap()
        );
    }

    #[test]
    fn rejects_unsupported_or_malformed_server_scopes() {
        for server in [
            "",
            "   ",
            "example.com/repo",
            "svn+ssh://example.com/repo",
            "file:///tmp/repo",
            "ftp://example.com/repo",
            "svn://",
            "svn:///repo",
            "http://user:secret@example.com/repo",
            "https://:secret@example.com/repo",
            "https://example.com/repo\n",
            "svn://example.com/\0repo",
            "svn://exa\tmple.com/repo",
            "http://example.com:notaport/repo",
        ] {
            let error = normalize_server_key(server).unwrap_err().to_string();
            assert!(
                !error.contains("secret"),
                "validation error must not expose credentials: {error}"
            );
        }
    }

    #[test]
    fn validates_credentials_without_returning_password() {
        let server = unique_server("svn", "validate");
        let info = configure_credentials(&server, "  alice  ".into(), "pw".into()).unwrap();
        assert_eq!(info.server, server);
        assert_eq!(info.username, "alice");
        let json = serde_json::to_value(&info).unwrap();
        assert_eq!(json["server"], server);
        assert_eq!(json["username"], "alice");
        assert!(json.get("password").is_none());
        assert!(!json.to_string().contains("pw"));

        for (username, password) in [
            ("", "pw"),
            ("   ", "pw"),
            ("a\n", "pw"),
            ("a\r", "pw"),
            ("a\0", "pw"),
            ("alice", ""),
            ("alice", "a\nb"),
            ("alice", "a\rb"),
            ("alice", "a\0b"),
        ] {
            let error = configure_credentials(&server, username.into(), password.into())
                .unwrap_err()
                .to_string();
            assert!(!error.contains("pw"), "{error}");
        }
        remove_credential(&server, "alice").unwrap();

        for server in [
            "svn+ssh://example.com/repo",
            "file:///repo",
            "https://user:pw@host",
        ] {
            let error = configure_credentials(server, "alice".into(), "pw".into())
                .unwrap_err()
                .to_string();
            assert!(!error.contains("pw"), "{error}");
        }
    }

    #[test]
    fn storage_replaces_removes_and_keeps_newest_default() {
        let server = unique_server("svn", "store");
        configure_credentials(&server, "alice".into(), "first".into()).unwrap();
        configure_credentials(&server, "bob".into(), "second".into()).unwrap();
        configure_credentials(&server, "alice".into(), "replaced".into()).unwrap();

        let listed = list_credentials();
        let entries: Vec<_> = listed
            .iter()
            .filter(|entry| entry.server == server)
            .map(|entry| entry.username.as_str())
            .collect();
        assert_eq!(entries, ["bob", "alice"]);
        assert!(
            listed
                .iter()
                .all(|entry| !entry.username.contains("first")
                    && !entry.username.contains("replaced"))
        );

        let snapshot_entries = snapshot().unwrap();
        let default = credentials_for(&snapshot_entries, &[format!("{server}/repo")]).unwrap();
        assert_eq!(default.username, "alice");
        assert_eq!(default.password, "replaced");
        let encoded = server.replacen("://", "://alice@", 1);
        let selected = credentials_for(&snapshot_entries, &[format!("{encoded}/repo")]).unwrap();
        assert_eq!(selected.username, "alice");
        assert_eq!(selected.password, "replaced");

        let bob_url = server.replacen("://", "://bob@", 1);
        let selected = credentials_for(&snapshot_entries, &[format!("{bob_url}/repo")]).unwrap();
        assert_eq!(selected.username, "bob");
        assert_eq!(selected.password, "second");

        remove_credential(&server, "alice").unwrap();
        let snapshot_entries = snapshot().unwrap();
        let default = credentials_for(&snapshot_entries, &[format!("{server}/repo")]).unwrap();
        assert_eq!(default.username, "bob");
        let missing = server.replacen("://", "://alice@", 1);
        assert!(credentials_for(&snapshot_entries, &[format!("{missing}/repo")]).is_none());

        remove_credential(&server, "bob").unwrap();
        assert!(list_credentials()
            .iter()
            .all(|entry| entry.server != server));
    }

    #[test]
    fn remembers_successful_connections_and_keeps_updates_remembered() {
        let server = unique_server("svn", "remember");
        let configured = configure_credentials(&server, "alice".into(), "first".into()).unwrap();
        assert!(!configured.remembered);
        let remembered = remember_connection(&format!("{server}/repo"))
            .unwrap()
            .expect("connection should be saved");
        assert_eq!(remembered.server, server);
        assert_eq!(remembered.username, "alice");
        assert!(remembered.url.contains("alice@"), "{}", remembered.url);
        assert!(list_credentials().iter().any(|entry| {
            entry.server == server && entry.username == "alice" && entry.remembered
        }));
        assert!(list_saved_connections().iter().any(|connection| {
            connection.url == remembered.url && connection.username == "alice"
        }));

        let updated = configure_credentials(&server, "alice".into(), "second".into()).unwrap();
        assert!(updated.remembered);
        remove_saved_connection(&remembered.url, "alice").unwrap();
        assert!(list_saved_connections()
            .iter()
            .all(|connection| connection.url != remembered.url));
        assert!(list_credentials()
            .iter()
            .all(|entry| entry.server != server || entry.username != "alice"));
        assert!(remember_connection(&format!("{server}/repo"))
            .unwrap()
            .is_none());
    }

    #[test]
    fn persisted_connections_round_trip_with_private_file_permissions() {
        let root = std::env::temp_dir().join(format!(
            "fksvn-remembered-{}-{}",
            std::process::id(),
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        let path = root.join("nested").join(REMEMBERED_FILE_NAME);
        let entries = vec![
            Credential {
                server: "svn://persist.invalid:39691".into(),
                username: "alice".into(),
                password: "secret value".into(),
                remembered: true,
            },
            Credential {
                server: "svn://session-only.invalid".into(),
                username: "bob".into(),
                password: "session".into(),
                remembered: false,
            },
        ];
        let connections = vec![SavedConnection {
            url: "svn://alice@persist.invalid:39691/repo".into(),
            server: "svn://persist.invalid:39691".into(),
            username: "alice".into(),
        }];
        write_remembered_file(&path, &entries, &connections).unwrap();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mode = fs::metadata(&path).unwrap().permissions().mode() & 0o777;
            assert_eq!(mode, 0o600);
        }
        let (loaded_entries, loaded_connections) = load_remembered_file(&path).unwrap();
        assert_eq!(loaded_entries.len(), 1);
        assert_eq!(loaded_entries[0].server, "svn://persist.invalid:39691");
        assert_eq!(loaded_entries[0].username, "alice");
        assert_eq!(loaded_entries[0].password, "secret value");
        assert!(loaded_entries[0].remembered);
        assert_eq!(loaded_connections.len(), 1);
        assert_eq!(
            loaded_connections[0].url,
            "svn://alice@persist.invalid:39691/repo"
        );
        assert_eq!(loaded_connections[0].username, "alice");

        write_remembered_file(&path, &[], &[]).unwrap();
        let (empty_entries, empty_connections) = load_remembered_file(&path).unwrap();
        assert!(empty_entries.is_empty());
        assert!(empty_connections.is_empty());
        let (missing_entries, missing_connections) =
            load_remembered_file(&root.join("missing.json")).unwrap();
        assert!(missing_entries.is_empty());
        assert!(missing_connections.is_empty());
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn invalid_persisted_entries_are_skipped_and_corrupt_files_report_errors() {
        let root = std::env::temp_dir().join(format!(
            "fksvn-remembered-invalid-{}-{}",
            std::process::id(),
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        fs::create_dir_all(&root).unwrap();
        let path = root.join(REMEMBERED_FILE_NAME);
        fs::write(
            &path,
            serde_json::to_vec(&RememberedFile {
                version: 2,
                connections: vec![
                    StoredCredential {
                        url: "svn://alice@Valid.invalid:3690/repo".into(),
                        server: "svn://Valid.invalid:3690".into(),
                        username: " alice ".into(),
                        password: "secret".into(),
                    },
                    StoredCredential {
                        url: "svn+ssh://bob@ignored.invalid/repo".into(),
                        server: "svn+ssh://ignored.invalid".into(),
                        username: "bob".into(),
                        password: "secret".into(),
                    },
                    StoredCredential {
                        url: "https://carol@empty.invalid/repo".into(),
                        server: "https://empty.invalid".into(),
                        username: "carol".into(),
                        password: String::new(),
                    },
                    StoredCredential {
                        url: "https://dave@mismatch.invalid/repo".into(),
                        server: "https://mismatch.invalid".into(),
                        username: "other".into(),
                        password: "secret".into(),
                    },
                ],
            })
            .unwrap(),
        )
        .unwrap();
        let (loaded, connections) = load_remembered_file(&path).unwrap();
        assert_eq!(loaded.len(), 1);
        assert_eq!(loaded[0].server, "svn://valid.invalid");
        assert_eq!(loaded[0].username, "alice");
        assert_eq!(connections.len(), 1);
        assert!(
            connections[0]
                .url
                .to_lowercase()
                .contains("alice@valid.invalid"),
            "{}",
            connections[0].url
        );

        fs::write(&path, b"{not json").unwrap();
        let error = load_remembered_file(&path).unwrap_err().to_string();
        assert!(error.contains("格式无效"), "{error}");
        assert!(!error.contains("secret"));
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn matches_percent_decoded_usernames_and_server_scopes() {
        let entries = vec![
            credential("svn://auth.invalid:39691", "alice smith", "secret"),
            credential("https://auth.invalid:8443", "alice", "ssl-secret"),
            credential("http://auth.invalid:8443", "alice", "http-secret"),
        ];
        assert_eq!(
            credentials_for(
                &entries,
                &["svn://alice%20smith@AUTH.invalid:39691/repo".into()]
            )
            .unwrap()
            .password,
            "secret"
        );
        assert_eq!(
            credentials_for(&entries, &["svn://alice@auth.invalid:39691/repo".into()])
                .map(|entry| entry.password),
            None
        );
        assert_eq!(
            credentials_for(&entries, &["https://alice@auth.invalid:8443/repo".into()])
                .unwrap()
                .password,
            "ssl-secret"
        );
        assert_eq!(
            credentials_for(&entries, &["http://alice@auth.invalid:8443/repo".into()])
                .unwrap()
                .password,
            "http-secret"
        );
        for url in [
            "svn://auth.invalid/repo",
            "svn://other.invalid:39691/repo",
            "svn://alice@auth.invalid:39692/repo",
            "file:///repo",
            "svn+ssh://alice@auth.invalid/repo",
            "svn://alice:secret@auth.invalid:39691/repo",
            "svn://auth.invalid:39691/repo\n",
        ] {
            assert!(credentials_for(&entries, &[url.into()]).is_none(), "{url}");
        }
    }

    #[test]
    fn requires_every_explicit_url_to_share_one_server_scope() {
        let entries = vec![
            credential("svn://one.invalid", "alice", "one-secret"),
            credential("svn://two.invalid", "alice", "two-secret"),
            credential("https://one.invalid", "alice", "tls-secret"),
        ];
        assert!(credentials_for(
            &entries,
            &[
                "svn://one.invalid/repo/a".into(),
                "svn://ONE.invalid:3690/repo/b".into(),
            ]
        )
        .is_some());
        for urls in [
            vec![
                "svn://one.invalid:3690/repo/a".to_string(),
                "svn://two.invalid:3690/repo/b".to_string(),
            ],
            vec![
                "svn://one.invalid:3690/repo/a".to_string(),
                "https://one.invalid:3690/repo/b".to_string(),
            ],
            vec![
                "svn://alice@one.invalid:3690/repo/a".to_string(),
                "svn://bob@one.invalid:3690/repo/b".to_string(),
            ],
            vec![
                "svn://one.invalid:3690/repo/a".to_string(),
                "file:///repo".to_string(),
            ],
        ] {
            assert!(credentials_for(&entries, &urls).is_none(), "{urls:?}");
        }
        // A URL without a username can reuse the account fixed by another URL.
        let selected = credentials_for(
            &entries,
            &[
                "svn://alice@one.invalid:3690/a".into(),
                "svn://one.invalid/b".into(),
            ],
        )
        .unwrap();
        assert_eq!(selected.server, "svn://one.invalid");
        assert_eq!(selected.username, "alice");
        assert!(credentials_for(&entries, &[]).is_none());
    }
}

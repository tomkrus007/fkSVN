<template>
  <div class="repository-view compact-workbench" :aria-label="$t('repository.title')">
    <el-card class="repository-card">
      <div class="repository-toolbar">
        <el-input
          v-model="urlInput"
          class="url-field"
          :placeholder="$t('repository.urlPlaceholder')"
          :aria-label="$t('repository.urlLabel')"
          :disabled="opening"
          clearable
          @keyup.enter="openFromInputs"
        >
          <template #prefix>
            <el-icon><Link /></el-icon>
          </template>
        </el-input>
        <el-input
          v-model="revisionInput"
          class="revision-field"
          :placeholder="$t('repository.revisionPlaceholder')"
          :aria-label="$t('repository.revisionLabel')"
          :disabled="opening"
          clearable
          @keyup.enter="openFromInputs"
        >
          <template #prefix>
            <el-icon><PriceTag /></el-icon>
          </template>
        </el-input>
        <div class="toolbar-actions">
          <el-button type="primary" :loading="opening" :disabled="opening || loading || operationLocked" @click="openFromInputs">
            <el-icon><FolderOpened /></el-icon>
            {{ $t('repository.open') }}
          </el-button>
          <el-button :loading="loading && !opening" :disabled="opening || loading || !currentUrl || operationLocked" @click="refreshRepository">
            <el-icon><Refresh /></el-icon>
            {{ $t('repository.refresh') }}
          </el-button>
          <el-button :disabled="!parentUrl || opening || loading || operationLocked" @click="goToParent">
            <el-icon><ArrowLeft /></el-icon>
            {{ $t('repository.parent') }}
          </el-button>
          <el-button :disabled="!currentUrl || operationLocked" @click="copyCurrentUrl">
            <el-icon><CopyDocument /></el-icon>
            {{ $t('repository.copyUrl') }}
          </el-button>
        </div>
      </div>

      <div class="repository-connections">
        <span class="repository-connections-label">{{ $t('repository.savedConnections') }}</span>
        <el-select
          v-model="selectedConnectionKey"
          class="saved-connections"
          :placeholder="$t('repository.savedConnections')"
          :aria-label="$t('repository.savedConnections')"
          :disabled="opening || !savedConnections.length"
          :no-data-text="$t('repository.noSavedConnections')"
          @change="onSavedConnectionChange"
        >
          <el-option
            v-for="connection in savedConnections"
            :key="connectionKey(connection)"
            :label="connection.url"
            :value="connectionKey(connection)"
          >
            <span class="saved-connection-option">{{ connection.url }}</span>
            <span class="saved-connection-user">{{ connection.username }}</span>
          </el-option>
        </el-select>
        <el-button
          v-if="selectedSavedConnection"
          size="small"
          class="forget-connection"
          :disabled="opening || operationLocked || forgettingConnection"
          :loading="forgettingConnection"
          @click="forgetSelectedConnection"
        >
          {{ $t('repository.forgetConnection') }}
        </el-button>
        <span v-if="selectedSavedConnection" class="repository-connection-hint" role="status">
          {{ $t('repository.savedConnectionHint', { username: selectedSavedConnection.username }) }}
        </span>
      </div>

      <div class="repository-credentials">
        <span class="repository-credentials-label">{{ $t('svnAuth.inlineLabel') }}</span>
        <SvnCredentialFields
          v-model:username="credentials.username"
          v-model:password="credentials.password"
          :disabled="opening"
        />
        <span class="repository-credentials-hint">{{ $t('svnAuth.inlineHint') }}</span>
      </div>

      <div v-if="error" class="repository-error" role="alert">
        <span>{{ error }}</span>
        <el-button size="small" :disabled="opening || loading || operationLocked" @click="openFromInputs">
          {{ $t('repository.retry') }}
        </el-button>
      </div>

      <div v-if="location" class="repository-breadcrumbs" :aria-label="$t('repository.breadcrumbs')">
        <nav class="breadcrumb-trail">
          <template v-for="(crumb, index) in breadcrumbs" :key="crumb.url">
            <span v-if="index > 0" class="breadcrumb-sep" aria-hidden="true">/</span>
            <button
              type="button"
              class="breadcrumb-item"
              :class="{ current: index === breadcrumbs.length - 1 }"
              :aria-current="index === breadcrumbs.length - 1 ? 'page' : undefined"
              :title="crumb.url"
              :disabled="opening || operationLocked"
              @click="enterDirectory(crumb.url)"
            >
              {{ crumb.name }}
            </button>
          </template>
        </nav>
      </div>

      <div v-if="!location" v-loading="opening" class="repository-guide" :element-loading-text="$t('repository.loading')">
        <el-empty :description="$t('repository.emptyHint')">
          <template #image>
            <el-icon class="guide-icon"><FolderOpened /></el-icon>
          </template>
        </el-empty>
      </div>

      <div v-else class="repository-body">
        <aside class="repository-tree-pane">
          <div class="pane-header">
            <span class="card-title">
              <el-icon><FolderOpened /></el-icon>
              {{ $t('repository.treeTitle') }}
            </span>
          </div>
          <div class="tree-scroll" role="tree" :aria-label="$t('repository.treeTitle')">
            <div v-for="node in visibleTreeNodes" :key="node.url" class="tree-node-wrapper">
              <div
                class="tree-node"
                :class="{ current: node.url === currentUrl, selected: node.url === selectedEntryUrl }"
                :style="{ paddingLeft: `${8 + node.depth * 16}px` }"
                role="treeitem"
                :aria-expanded="node.loaded && node.children.length > 0 ? expanded.has(node.url) : undefined"
                :aria-selected="node.url === currentUrl"
                :title="node.url"
                tabindex="0"
                @click="onTreeSelect(node)"
                @keydown.enter.prevent="onTreeSelect(node)"
                @keydown.space.prevent="onTreeSelect(node)"
                @contextmenu.prevent.stop="openTreeContextMenu($event, node)"
              >
                <button
                  v-if="node.loading || !node.loaded || node.children.length > 0"
                  type="button"
                  class="tree-toggle"
                  :disabled="node.loading || operationLocked"
                  :aria-label="expanded.has(node.url) ? $t('repository.collapse') : $t('repository.expand')"
                  :title="expanded.has(node.url) ? $t('repository.collapse') : $t('repository.expand')"
                  @click.stop="toggleTreeExpand(node)"
                >
                  <el-icon v-if="node.loading" class="is-loading"><Loading /></el-icon>
                  <span v-else class="tree-chevron" aria-hidden="true">{{ expanded.has(node.url) ? '▾' : '▸' }}</span>
                </button>
                <span v-else class="tree-toggle-spacer" aria-hidden="true"></span>
                <span class="tree-node-icon" aria-hidden="true">
                  <el-icon>
                    <FolderOpened v-if="expanded.has(node.url)" />
                    <Folder v-else />
                  </el-icon>
                </span>
                <span class="tree-node-name">{{ node.name }}</span>
              </div>
              <div v-if="node.error" class="tree-node-error" :style="{ paddingLeft: `${28 + node.depth * 16}px` }" role="alert">
                <span :title="node.error">{{ node.error }}</span>
                <el-button size="small" text :disabled="node.loading || operationLocked" @click.stop="retryTreeNode(node)">
                  {{ $t('repository.retry') }}
                </el-button>
              </div>
            </div>
          </div>
        </aside>

        <section class="repository-entries-pane">
          <div class="pane-header">
            <span class="card-title">
              <el-icon><List /></el-icon>
              {{ $t('repository.entriesTitle') }}
            </span>
            <span v-if="currentDirectoryName" class="entries-current" :title="currentUrl">{{ currentDirectoryName }}</span>
          </div>
          <div class="entries-content">
            <div v-if="entriesError" class="table-error" role="alert">
              <span>{{ entriesError }}</span>
              <el-button size="small" :disabled="loading || opening || operationLocked" @click="retryEntries">
                {{ $t('repository.retry') }}
              </el-button>
            </div>
            <el-table
              v-else
              v-loading="loading"
              :element-loading-text="$t('repository.loading')"
              :data="sortedEntries"
              row-key="url"
              highlight-current-row
              :current-row-key="selectedEntryUrl"
              :default-sort="{ prop: 'name', order: 'ascending' }"
              class="entries-table"
              height="100%"
              :row-style="{ cursor: 'pointer' }"
              @sort-change="handleSortChange"
              @row-click="handleRowClick"
              @row-contextmenu="handleRowContextMenu"
              @row-dblclick="handleRowDblClick"
            >
              <el-table-column
                prop="name"
                :label="$t('repository.columns.name')"
                min-width="220"
                sortable="custom"
                :sort-orders="['ascending', 'descending']"
              >
                <template #default="{ row }">
                  <div class="entry-name-cell">
                    <FileTypeIcon :path="row.name" :directory="row.is_directory" />
                    <span class="entry-name" :title="row.name">{{ row.name }}</span>
                  </div>
                </template>
              </el-table-column>
              <el-table-column
                prop="kind"
                :label="$t('repository.columns.kind')"
                width="86"
                align="center"
                sortable="custom"
                :sort-orders="['ascending', 'descending']"
              >
                <template #default="{ row }">{{ $t(row.is_directory ? 'repository.kindDirectory' : 'repository.kindFile') }}</template>
              </el-table-column>
              <el-table-column
                prop="size"
                :label="$t('repository.columns.size')"
                width="100"
                align="right"
                sortable="custom"
                :sort-orders="['ascending', 'descending']"
              >
                <template #default="{ row }">{{ row.is_directory ? '—' : formatRepositorySize(row.size) }}</template>
              </el-table-column>
              <el-table-column
                prop="revision"
                :label="$t('repository.columns.revision')"
                width="126"
                align="center"
                sortable="custom"
                :sort-orders="['ascending', 'descending']"
              >
                <template #default="{ row }">{{ revisionText(row.revision) }}</template>
              </el-table-column>
              <el-table-column
                prop="author"
                :label="$t('repository.columns.author')"
                width="140"
                sortable="custom"
                :sort-orders="['ascending', 'descending']"
              >
                <template #default="{ row }">
                  <span class="cell-ellipsis" :title="row.author || '—'">{{ row.author || '—' }}</span>
                </template>
              </el-table-column>
              <el-table-column
                prop="date"
                :label="$t('repository.columns.date')"
                width="176"
                sortable="custom"
                :sort-orders="['ascending', 'descending']"
              >
                <template #default="{ row }">
                  <span class="cell-ellipsis" :title="row.date ? formatDate(row.date) : '—'">
                    {{ row.date ? formatDate(row.date) : '—' }}
                  </span>
                </template>
              </el-table-column>
              <template #empty>
                <div class="entries-empty">
                  <el-icon><FolderOpened /></el-icon>
                  <span>{{ loading ? $t('repository.loading') : $t('repository.emptyDirectory') }}</span>
                </div>
              </template>
            </el-table>
          </div>
        </section>
      </div>

      <div v-if="location" class="repository-status">
        <span>{{ $t('repository.statusRevision', { revision: revisionText(location.revision) }) }}</span>
        <span>{{ $t('repository.statusEntries', { count: entries.length }) }}</span>
        <span class="status-hint">{{ $t('repository.statusHint') }}</span>
      </div>
    </el-card>

    <div
      v-if="contextMenu.visible"
      class="repository-context-menu"
      role="menu"
      :style="{ left: `${contextMenu.x}px`, top: `${contextMenu.y}px` }"
      @click.stop
      @contextmenu.prevent.stop
    >
      <button type="button" class="context-menu-item" role="menuitem" :disabled="menuDisabled" @click="handleExportAction">
        <el-icon><Download /></el-icon>
        <span>{{ $t('repository.context.export') }}</span>
      </button>
      <button
        v-if="contextMenu.target?.isDirectory"
        type="button"
        class="context-menu-item"
        role="menuitem"
        :disabled="menuDisabled"
        @click="handleCheckoutAction"
      >
        <el-icon><FolderOpened /></el-icon>
        <span>{{ $t('repository.context.checkout') }}</span>
      </button>
      <button type="button" class="context-menu-item" role="menuitem" :disabled="menuDisabled" @click="handleCopyAction">
        <el-icon><CopyDocument /></el-icon>
        <span>{{ $t('repository.context.copyUrl') }}</span>
      </button>
      <button
        v-if="contextMenu.target && !contextMenu.target.isDirectory"
        type="button"
        class="context-menu-item"
        role="menuitem"
        disabled
        :title="$t('repository.context.fileCheckoutUnavailable')"
      >
        <el-icon><FolderOpened /></el-icon>
        <span>{{ $t('repository.context.checkout') }}</span>
      </button>
    </div>

    <el-dialog
      v-model="transfer.visible"
      :title="transferDialogTitle"
      width="min(640px, 92vw)"
      append-to-body
      :close-on-click-modal="false"
      :close-on-press-escape="!transfer.loading"
      :show-close="!transfer.loading"
      :before-close="beforeTransferClose"
      @closed="onTransferClosed"
    >
      <div class="transfer-dialog-body compact-workbench">
        <el-form :model="transfer.form" :disabled="transfer.loading" label-position="top" class="transfer-form">
          <el-form-item :label="$t('repository.sourceUrl')">
            <el-input
              :model-value="transfer.source?.url || ''"
              readonly
              :title="transfer.source?.url || ''"
              class="source-url-input"
            />
          </el-form-item>
          <el-form-item :label="$t('repository.revision')">
            <el-input
              v-model="transfer.form.revision"
              :placeholder="$t('repository.revisionPlaceholder')"
              :disabled="transfer.loading"
              clearable
              @keyup.enter="startTransfer"
            />
          </el-form-item>
          <el-form-item :label="$t('repository.targetDirectory')" required>
            <el-input
              v-model="transfer.form.target"
              :placeholder="$t('repository.targetPlaceholder')"
              :disabled="transfer.loading"
              clearable
              @keyup.enter="startTransfer"
            >
              <template #prefix>
                <el-icon><Folder /></el-icon>
              </template>
              <template #append>
                <el-button :disabled="transfer.loading" @click="selectParentDirectory">
                  <el-icon><FolderOpened /></el-icon>
                  {{ $t('repository.browse') }}
                </el-button>
              </template>
            </el-input>
          </el-form-item>
          <el-form-item :label="$t('repository.depth')">
            <el-select v-model="transfer.form.depth" :disabled="transfer.loading" class="depth-select">
              <el-option v-for="option in depthOptions" :key="option.value" :label="$t(option.label)" :value="option.value" />
            </el-select>
          </el-form-item>
          <el-form-item class="checkbox-item">
            <el-checkbox v-model="transfer.form.ignoreExternals" :disabled="transfer.loading">
              {{ $t('repository.ignoreExternals') }}
            </el-checkbox>
          </el-form-item>
        </el-form>

        <el-alert v-if="transfer.error" :title="transfer.error" type="error" show-icon :closable="false" />
        <div v-if="transfer.loading && !progress.state.phase" class="transfer-preparing" role="status">
          {{ $t('common.loading') }}
        </div>
        <SvnProgressPanel v-if="progress.state.phase" :state="progress.state" :task="operation" :target="transfer.form.target" />

        <div
          v-if="transfer.result && !transfer.loading"
          class="transfer-result"
          :class="{ failed: !transfer.result.success }"
          role="status"
        >
          <div class="result-header">
            <span class="result-title">
              <el-icon>
                <CircleCheck v-if="transfer.result.success" />
                <InfoFilled v-else />
              </el-icon>
              <strong>{{ resultSummary }}</strong>
            </span>
            <el-tag :type="resultTagType" size="small">{{ resultTagLabel }}</el-tag>
          </div>
          <div class="result-output">
            <div class="output-header">
              <span class="output-title">
                <el-icon><Document /></el-icon>
                {{ $t('repository.resultOutput') }}
              </span>
            </div>
            <el-input :model-value="transfer.result.output" type="textarea" :rows="8" readonly class="output-textarea" />
          </div>
        </div>

        <el-alert v-if="transfer.lockedRequest" type="warning" :closable="false" :title="$t('repository.lockedHint')">
          <el-button
            :loading="transfer.loading"
            :disabled="transfer.loading || workspaceStore.operationBusy"
            @click="cleanupAndRetry"
          >
            {{ $t('repository.cleanupRetry') }}
          </el-button>
        </el-alert>
      </div>
      <template #footer>
        <div class="transfer-footer">
          <el-button :disabled="transfer.loading" @click="closeTransferDialog">{{ footerCloseLabel }}</el-button>
          <el-button v-if="transfer.result?.success && transfer.mode === 'export'" type="primary" @click="openExportFolder">
            <el-icon><FolderOpened /></el-icon>
            {{ $t('repository.openFolder') }}
          </el-button>
          <el-button
            v-if="transfer.result?.success && transfer.mode === 'checkout'"
            type="primary"
            :loading="openingWorkspace"
            :disabled="openingWorkspace"
            @click="openCheckedOutWorkspace"
          >
            <el-icon><FolderOpened /></el-icon>
            {{ $t('repository.openWorkspace') }}
          </el-button>
          <el-button
            v-if="!transfer.result?.success"
            type="primary"
            :loading="transfer.loading"
            :disabled="transfer.loading || workspaceStore.operationBusy"
            @click="startTransfer"
          >
            <el-icon>
              <Download v-if="transfer.mode === 'export'" />
              <FolderOpened v-else />
            </el-icon>
            {{ $t(transfer.mode === 'export' ? 'repository.startExport' : 'repository.startCheckout') }}
          </el-button>
        </div>
      </template>
    </el-dialog>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { onBeforeRouteLeave, useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { ElMessage } from 'element-plus/es/components/message/index'
import { open } from '@tauri-apps/plugin-dialog'
import FileTypeIcon from '@/components/FileTypeIcon.vue'
import SvnProgressPanel from '@/components/SvnProgressPanel.vue'
import SvnCredentialFields from '@/components/SvnCredentialFields.vue'
import {
  InlineCredentialError,
  authFailureMessageKey,
  inlineCredentialErrorKey,
  listSavedSvnConnections,
  rememberSvnConnection,
  removeSavedSvnConnection,
  saveInlineSvnCredentials,
  type SavedSvnConnectionInfo,
  type SvnCredentialInfo,
} from '@/api/svnAuth'
import { operationCancelled, useSvnOperation } from '@/composables/useSvnOperation'
import { useSvnProgress } from '@/composables/useSvnProgress'
import { useWorkspace } from '@/composables/useWorkspace'
import { useWorkspaceStore } from '@/stores/workspace'
import {
  openWorkspaceTarget,
  svnBrowseEntries,
  svnCheckout,
  svnCleanup,
  svnExportUrl,
  svnRepositoryInfo,
  type RepositoryDepth,
  type RepositoryEntry,
  type RepositoryLocation,
} from '@/api/svn'
import {
  formatRepositorySize,
  normalizeRepositoryUrl,
  repositoryBreadcrumbs,
  repositoryDisplayName,
  repositoryParentUrl,
  suggestLocalTarget,
} from '@/utils/repositoryBrowser'
import { writeClipboardText } from '@/utils/clipboard'
import { parseRevision, revisionText } from '@/utils/revision'

const URL_STORAGE_KEY = 'fksvn-remote-browser-url'
const PARENT_STORAGE_KEY = 'fksvn-remote-browser-parent'

const { t, locale } = useI18n()
const router = useRouter()
const workspaceStore = useWorkspaceStore()
const { loadWorkspace } = useWorkspace()
const operation = useSvnOperation()
const progress = useSvnProgress()

const readStorage = (key: string): string => {
  try {
    return localStorage.getItem(key) || ''
  } catch {
    return ''
  }
}

const writeStorage = (key: string, value: string) => {
  try {
    localStorage.setItem(key, value)
  } catch {
    // Storage can be unavailable in restricted webviews.
  }
}

interface ContextTarget {
  url: string
  name: string
  isDirectory: boolean
}

type TransferMode = 'export' | 'checkout'

interface TransferRequest {
  mode: TransferMode
  sourceUrl: string
  target: string
  revision?: number
  depth: RepositoryDepth
  ignoreExternals: boolean
}

interface TransferResult {
  success: boolean
  cancelled: boolean
  output: string
}

interface TreeNode {
  url: string
  name: string
  parentUrl: string | null
  depth: number
  loading: boolean
  loaded: boolean
  error: string
  children: string[]
}

const urlInput = ref(readStorage(URL_STORAGE_KEY))
const revisionInput = ref('')
const currentUrl = ref('')
const currentRevision = ref<number | undefined>(undefined)
const location = ref<RepositoryLocation | null>(null)
const rootUrl = ref('')
const entries = ref<RepositoryEntry[]>([])
const loading = ref(false)
const opening = ref(false)
const error = ref('')
const entriesError = ref('')
const selectedEntryUrl = ref('')

const treeNodes = reactive<Record<string, TreeNode>>({})
const expanded = reactive(new Set<string>())

const contextMenu = reactive({
  visible: false,
  x: 0,
  y: 0,
  target: null as ContextTarget | null,
})

const transfer = reactive({
  visible: false,
  mode: 'export' as TransferMode,
  source: null as ContextTarget | null,
  form: {
    revision: '',
    target: '',
    depth: 'infinity' as RepositoryDepth,
    ignoreExternals: false,
  },
  loading: false,
  error: '',
  result: null as TransferResult | null,
  lockedRequest: null as TransferRequest | null,
  completedTarget: '',
})

const openingWorkspace = ref(false)

const depthOptions: Array<{ value: RepositoryDepth; label: string }> = [
  { value: 'infinity', label: 'repository.depthInfinity' },
  { value: 'immediates', label: 'repository.depthImmediates' },
  { value: 'files', label: 'repository.depthFiles' },
  { value: 'empty', label: 'repository.depthEmpty' },
]

const operationLocked = computed(() => workspaceStore.operationBusy || transfer.loading)
const menuDisabled = computed(() => operationLocked.value || opening.value || loading.value)

const credentials = reactive({
  username: '',
  password: '',
})
const credentialSubmitted = ref(false)
const savedConnections = ref<SavedSvnConnectionInfo[]>([])
const selectedConnectionKey = ref('')
const forgettingConnection = ref(false)

const connectionKey = (connection: SavedSvnConnectionInfo) =>
  `${connection.url}\u0000${connection.username}`

const selectedSavedConnection = computed<SavedSvnConnectionInfo | null>(() =>
  savedConnections.value.find(connection => connectionKey(connection) === selectedConnectionKey.value) ?? null,
)

const loadSavedConnections = async () => {
  try {
    savedConnections.value = await listSavedSvnConnections()
  } catch {
    // Saved connection list is optional metadata.
  }
}

const upsertSavedConnection = (connection: SavedSvnConnectionInfo) => {
  const key = connectionKey(connection)
  const index = savedConnections.value.findIndex(entry => connectionKey(entry) === key)
  if (index >= 0) savedConnections.value.splice(index, 1, { ...connection })
  else savedConnections.value.push({ ...connection })
}

const onSavedConnectionChange = (key: string) => {
  const connection = savedConnections.value.find(entry => connectionKey(entry) === key)
  if (!connection) return
  selectedConnectionKey.value = connectionKey(connection)
  urlInput.value = connection.url
  credentials.username = ''
  credentials.password = ''
  error.value = ''
}

const forgetSelectedConnection = async () => {
  const selected = selectedSavedConnection.value
  if (!selected || forgettingConnection.value || opening.value || operationLocked.value) return
  forgettingConnection.value = true
  try {
    await removeSavedSvnConnection(selected.url, selected.username)
    savedConnections.value = savedConnections.value.filter(entry => connectionKey(entry) !== connectionKey(selected))
    selectedConnectionKey.value = ''
    ElMessage.success(t('repository.forgottenConnection'))
  } catch (error) {
    ElMessage.error(String(error))
  } finally {
    forgettingConnection.value = false
  }
}

watch(urlInput, value => {
  const selected = selectedSavedConnection.value
  if (selected && value.trim() !== selected.url) selectedConnectionKey.value = ''
})

const rememberConnection = async (url: string) => {
  try {
    const saved = await rememberSvnConnection(url)
    if (saved) upsertSavedConnection(saved)
  } catch {
    // Failing to save a connection must not fail browsing.
  }
}

const formatError = (err: unknown): string => err instanceof Error ? err.message : String(err)

const saveInlineCredentials = async (url: string): Promise<{ ok: true } | { ok: false; message: string }> => {
  try {
    const saved: SvnCredentialInfo | null = await saveInlineSvnCredentials(url, credentials.username, credentials.password)
    credentialSubmitted.value = saved !== null
    return { ok: true }
  } catch (err) {
    if (!credentials.username.trim() && !credentials.password && err instanceof InlineCredentialError) {
      credentialSubmitted.value = false
      return { ok: true }
    }
    return { ok: false, message: t(inlineCredentialErrorKey(url, err)) }
  }
}

const authErrorMessage = (
  err: unknown,
  url: string | undefined,
  submitted = credentialSubmitted.value,
): string | null => {
  const key = authFailureMessageKey(err, url, submitted)
  return key ? t(key) : null
}

const loadFailureMessage = (
  err: unknown,
  url: string | undefined,
  submitted = credentialSubmitted.value || selectedSavedConnection.value !== null,
): string => {
  const authMessage = authErrorMessage(err, url, submitted)
  return authMessage ?? `${t('repository.loadFailed')}：${formatError(err)}`
}

const normalizeKey = (url: string): string => {
  try {
    return normalizeRepositoryUrl(url)
  } catch {
    return url.trim()
  }
}

class StaleRequestError extends Error {}

let generation = 0
let cacheEpoch = 0
const dirCache = new Map<string, RepositoryEntry[]>()
let pendingDirRequests = new Map<string, Promise<RepositoryEntry[]>>()

const resetDirectoryCache = () => {
  cacheEpoch += 1
  dirCache.clear()
  pendingDirRequests = new Map()
}

const requestDirectoryEntries = async (url: string, gen: number): Promise<RepositoryEntry[]> => {
  if (gen !== generation) throw new StaleRequestError()
  const cached = dirCache.get(url)
  if (cached) return cached
  const pending = pendingDirRequests.get(url)
  if (pending) return pending
  const epoch = cacheEpoch
  const revision = currentRevision.value
  let request: Promise<RepositoryEntry[]>
  request = svnBrowseEntries(url, revision)
    .then(list => {
      const normalized = list.map(entry => ({ ...entry, url: normalizeKey(entry.url) }))
      if (epoch === cacheEpoch) dirCache.set(url, normalized)
      return normalized
    })
    .finally(() => {
      if (pendingDirRequests.get(url) === request) pendingDirRequests.delete(url)
    })
  pendingDirRequests.set(url, request)
  return request
}

const clearTree = () => {
  for (const key of Object.keys(treeNodes)) delete treeNodes[key]
  expanded.clear()
  rootUrl.value = ''
}

const ensureTreeNode = (url: string, name: string, parentUrl: string | null, depth: number): TreeNode => {
  const existing = treeNodes[url]
  if (existing) {
    if (name) existing.name = name
    existing.parentUrl = parentUrl
    existing.depth = depth
    return existing
  }
  const node = reactive<TreeNode>({
    url,
    name: name || repositoryDisplayName(url),
    parentUrl,
    depth,
    loading: false,
    loaded: false,
    error: '',
    children: [],
  })
  treeNodes[url] = node
  return node
}

const applyNodeChildren = (node: TreeNode, list: RepositoryEntry[]) => {
  const dirs = list
    .filter(entry => entry.is_directory)
    .map(entry => ({ url: normalizeKey(entry.url), name: entry.name || repositoryDisplayName(entry.url) }))
    .sort((a, b) => a.name.localeCompare(b.name, locale.value, { sensitivity: 'base' }))
  const childUrls: string[] = []
  for (const dir of dirs) {
    const child = ensureTreeNode(dir.url, dir.name, node.url, node.depth + 1)
    childUrls.push(child.url)
  }
  node.children = childUrls
  node.loaded = true
  node.error = ''
}

const ensureTreeForCurrent = async (url: string, currentEntries: RepositoryEntry[] | null, gen: number) => {
  if (!rootUrl.value || gen !== generation) return
  const crumbs = repositoryBreadcrumbs(rootUrl.value, url).map(crumb => ({
    name: crumb.name,
    url: normalizeKey(crumb.url),
  }))
  if (!crumbs.length) return
  ensureTreeNode(crumbs[0].url, crumbs[0].name, null, 0)
  for (let i = 0; i < crumbs.length - 1; i += 1) {
    if (gen !== generation) return
    const crumb = crumbs[i]
    const node = ensureTreeNode(crumb.url, crumb.name, i > 0 ? crumbs[i - 1].url : null, i)
    if (!node.loaded) {
      node.loading = true
      node.error = ''
      try {
        const list = await requestDirectoryEntries(crumb.url, gen)
        if (gen !== generation) return
        applyNodeChildren(node, list)
      } catch (err) {
        if (gen !== generation || err instanceof StaleRequestError) return
        node.error = loadFailureMessage(err, crumb.url)
        return
      } finally {
        node.loading = false
      }
    }
    if (gen !== generation) return
    expanded.add(crumb.url)
  }
  if (gen !== generation) return
  const currentCrumb = crumbs[crumbs.length - 1]
  const currentNode = ensureTreeNode(
    currentCrumb.url,
    currentCrumb.name,
    crumbs.length > 1 ? crumbs[crumbs.length - 2].url : null,
    crumbs.length - 1,
  )
  if (currentEntries) {
    applyNodeChildren(currentNode, currentEntries)
    currentNode.loading = false
  }
}

const loadTreeNode = async (node: TreeNode, expandAfter: boolean) => {
  const gen = generation
  node.loading = true
  node.error = ''
  try {
    const list = await requestDirectoryEntries(node.url, gen)
    if (gen !== generation) return
    applyNodeChildren(node, list)
    if (expandAfter) expanded.add(node.url)
  } catch (err) {
    if (gen !== generation || err instanceof StaleRequestError) return
    node.error = loadFailureMessage(err, node.url)
  } finally {
    node.loading = false
  }
}

const visibleTreeNodes = computed(() => {
  const result: TreeNode[] = []
  if (!rootUrl.value) return result
  const visit = (url: string) => {
    const node = treeNodes[url]
    if (!node) return
    result.push(node)
    if (!expanded.has(url)) return
    for (const childUrl of node.children) visit(childUrl)
  }
  visit(rootUrl.value)
  return result
})

const breadcrumbs = computed(() => {
  if (!location.value || !currentUrl.value) return []
  const root = rootUrl.value || location.value.repository_root
  return repositoryBreadcrumbs(root, currentUrl.value)
})

const parentUrl = computed(() => {
  if (!location.value || !currentUrl.value) return null
  const root = rootUrl.value || location.value.repository_root
  return repositoryParentUrl(root, currentUrl.value)
})

const currentDirectoryName = computed(() => currentUrl.value ? repositoryDisplayName(currentUrl.value) : '')

const formatDate = (value: string | null | undefined): string => {
  if (!value) return '—'
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? '—' : date.toLocaleString(locale.value)
}

type SortOrder = 'ascending' | 'descending' | null
const sortState = ref<{ prop: string; order: SortOrder }>({ prop: 'name', order: 'ascending' })

const handleSortChange = (payload: { prop?: string | null; order?: string | null }) => {
  const order = payload.order === 'ascending' || payload.order === 'descending' ? payload.order : null
  if (!order) {
    sortState.value = { prop: 'name', order: 'ascending' }
    return
  }
  sortState.value = { prop: payload.prop || 'name', order }
}

const toNumber = (value: number | string | null | undefined): number | null => {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null
  if (typeof value === 'string' && /^\d+$/.test(value)) return Number(value)
  return null
}

const toTimestamp = (value: string | null | undefined): number | null => {
  if (!value) return null
  const parsed = Date.parse(value)
  return Number.isFinite(parsed) ? parsed : null
}

const compareNullableNumber = (a: number | null, b: number | null, descending: boolean): number => {
  if (a === null && b === null) return 0
  if (a === null) return 1
  if (b === null) return -1
  return descending ? b - a : a - b
}

const compareNullableText = (a: string | null | undefined, b: string | null | undefined, descending: boolean): number => {
  const left = a || ''
  const right = b || ''
  if (!left && !right) return 0
  if (!left) return 1
  if (!right) return -1
  const result = left.localeCompare(right, locale.value, { sensitivity: 'base' })
  return descending ? -result : result
}

const sortedEntries = computed(() => {
  const { prop, order } = sortState.value
  const descending = order === 'descending'
  const compareName = (a: RepositoryEntry, b: RepositoryEntry) =>
    a.name.localeCompare(b.name, locale.value, { sensitivity: 'base' })
  return [...entries.value].sort((a, b) => {
    if (prop === 'kind') {
      const group = (Number(a.is_directory) - Number(b.is_directory)) * (descending ? 1 : -1)
      if (group !== 0) return group
      return compareName(a, b)
    }
    const group = Number(b.is_directory) - Number(a.is_directory)
    if (group !== 0) return group
    let result = 0
    if (prop === 'size') {
      const aSize = a.is_directory || typeof a.size !== 'number' ? null : a.size
      const bSize = b.is_directory || typeof b.size !== 'number' ? null : b.size
      result = compareNullableNumber(aSize, bSize, descending)
    } else if (prop === 'revision') {
      result = compareNullableNumber(toNumber(a.revision), toNumber(b.revision), descending)
    } else if (prop === 'author') {
      result = compareNullableText(a.author, b.author, descending)
    } else if (prop === 'date') {
      result = compareNullableNumber(toTimestamp(a.date), toTimestamp(b.date), descending)
    } else {
      result = compareName(a, b) * (descending ? -1 : 1)
    }
    return result !== 0 ? result : compareName(a, b)
  })
})

const parseRevisionValue = (raw: string): { ok: true; revision?: number } | { ok: false } => {
  const value = raw.trim()
  if (!value) return { ok: true }
  if (!/^\d+$/.test(value)) return { ok: false }
  const revision = parseRevision(value, false)
  if (typeof revision !== 'number' || !Number.isSafeInteger(revision) || revision < 0) return { ok: false }
  return { ok: true, revision }
}

const saveLastUrl = (url: string) => {
  writeStorage(URL_STORAGE_KEY, url)
}

const openRepository = async (url: string, revision: number | undefined, submitted = credentialSubmitted.value) => {
  const gen = ++generation
  closeContextMenu()
  resetDirectoryCache()
  clearTree()
  location.value = null
  currentUrl.value = ''
  currentRevision.value = undefined
  entries.value = []
  entriesError.value = ''
  error.value = ''
  selectedEntryUrl.value = ''
  opening.value = true
  loading.value = false
  let info: RepositoryLocation
  try {
    info = await svnRepositoryInfo(url, revision)
  } catch (err) {
    if (gen !== generation) return
    opening.value = false
    error.value = loadFailureMessage(err, url, submitted)
    return
  }
  if (gen !== generation) return
  opening.value = false
  const root = normalizeKey(info.repository_root)
  const current = normalizeKey(info.url || url)
  location.value = info
  rootUrl.value = root
  currentUrl.value = current
  currentRevision.value = revision
  urlInput.value = current
  revisionInput.value = revision === undefined ? '' : String(revision)
  ensureTreeNode(root, repositoryDisplayName(root), null, 0)
  loading.value = true
  let list: RepositoryEntry[]
  try {
    list = await requestDirectoryEntries(current, gen)
  } catch (err) {
    if (gen !== generation) return
    loading.value = false
    if (err instanceof StaleRequestError) return
    entriesError.value = loadFailureMessage(err, current, submitted)
    await ensureTreeForCurrent(current, null, gen)
    return
  }
  if (gen !== generation) return
  entries.value = list
  loading.value = false
  await ensureTreeForCurrent(current, list, gen)
  if (gen !== generation) return
  saveLastUrl(current)
  await rememberConnection(current)
}

const openFromInputs = async () => {
  if (opening.value || loading.value || operationLocked.value) return
  error.value = ''
  let url: string
  try {
    url = normalizeRepositoryUrl(urlInput.value)
  } catch (err) {
    error.value = `${t('repository.invalidUrl')}：${formatError(err)}`
    return
  }
  const parsed = parseRevisionValue(revisionInput.value)
  if (!parsed.ok) {
    error.value = t('repository.invalidRevision')
    return
  }
  const configured = await saveInlineCredentials(url)
  if (!configured.ok) {
    error.value = configured.message
    return
  }
  await openRepository(url, parsed.revision, credentialSubmitted.value)
}

const loadCurrentDirectory = async (url: string, force = false) => {
  if (!location.value || opening.value || operationLocked.value) return
  const gen = ++generation
  closeContextMenu()
  currentUrl.value = url
  urlInput.value = url
  selectedEntryUrl.value = ''
  entries.value = []
  entriesError.value = ''
  error.value = ''
  loading.value = true
  if (force) {
    dirCache.delete(url)
    pendingDirRequests.delete(url)
  }
  let list: RepositoryEntry[]
  try {
    list = await requestDirectoryEntries(url, gen)
  } catch (err) {
    if (gen !== generation) return
    loading.value = false
    if (err instanceof StaleRequestError) return
    entriesError.value = loadFailureMessage(err, url)
    await ensureTreeForCurrent(url, null, gen)
    return
  }
  if (gen !== generation) return
  entries.value = list
  loading.value = false
  await ensureTreeForCurrent(url, list, gen)
  if (gen !== generation) return
  saveLastUrl(url)
}

const enterDirectory = async (rawUrl: string) => {
  if (!location.value || opening.value || operationLocked.value) return
  const url = normalizeKey(rawUrl)
  if (url === currentUrl.value) return
  await loadCurrentDirectory(url)
}

const refreshRepository = async () => {
  if (!currentUrl.value || opening.value || loading.value || operationLocked.value) return
  const url = currentUrl.value
  const revision = currentRevision.value
  urlInput.value = url
  revisionInput.value = revision === undefined ? '' : String(revision)
  const configured = await saveInlineCredentials(url)
  if (!configured.ok) {
    error.value = configured.message
    return
  }
  await openRepository(url, revision, credentialSubmitted.value)
}

const retryEntries = async () => {
  if (!currentUrl.value || loading.value || opening.value || operationLocked.value) return
  await loadCurrentDirectory(currentUrl.value, true)
}

const goToParent = () => {
  if (!parentUrl.value || opening.value || operationLocked.value) return
  void enterDirectory(parentUrl.value)
}

const onTreeSelect = (node: TreeNode) => {
  if (opening.value || operationLocked.value) return
  void enterDirectory(node.url)
}

const toggleTreeExpand = async (node: TreeNode) => {
  if (node.loading || operationLocked.value) return
  if (expanded.has(node.url)) {
    expanded.delete(node.url)
    return
  }
  if (node.loaded) {
    expanded.add(node.url)
    return
  }
  await loadTreeNode(node, true)
}

const retryTreeNode = async (node: TreeNode) => {
  if (node.loading || operationLocked.value) return
  await loadTreeNode(node, true)
}

const openContextMenu = (event: MouseEvent, target: ContextTarget) => {
  event.preventDefault()
  event.stopPropagation()
  selectedEntryUrl.value = target.url
  const width = 188
  const height = 112
  contextMenu.x = Math.max(8, Math.min(event.clientX, window.innerWidth - width - 8))
  contextMenu.y = Math.max(8, Math.min(event.clientY, window.innerHeight - height - 8))
  contextMenu.target = target
  contextMenu.visible = true
}

const closeContextMenu = () => {
  contextMenu.visible = false
  contextMenu.target = null
}

const openTreeContextMenu = (event: MouseEvent, node: TreeNode) => {
  openContextMenu(event, { url: node.url, name: node.name, isDirectory: true })
}

const handleRowClick = (row: RepositoryEntry) => {
  selectedEntryUrl.value = row.url
}

const handleRowDblClick = (row: RepositoryEntry) => {
  if (!row.is_directory) return
  void enterDirectory(row.url)
}

const handleRowContextMenu = (row: RepositoryEntry, _column: unknown, event: MouseEvent) => {
  openContextMenu(event, { url: normalizeKey(row.url), name: row.name, isDirectory: row.is_directory })
}

const copyUrl = async (url: string) => {
  try {
    await writeClipboardText(url)
    ElMessage.success(t('repository.copied'))
  } catch (err) {
    ElMessage.error(`${t('common.error')}：${formatError(err)}`)
  }
}

const copyCurrentUrl = () => {
  if (!currentUrl.value || operationLocked.value) return
  void copyUrl(currentUrl.value)
}

const handleExportAction = () => {
  const target = contextMenu.target
  closeContextMenu()
  if (!target || menuDisabled.value) return
  openTransferDialog('export', target)
}

const handleCheckoutAction = () => {
  const target = contextMenu.target
  closeContextMenu()
  if (!target || !target.isDirectory || menuDisabled.value) return
  openTransferDialog('checkout', target)
}

const handleCopyAction = () => {
  const target = contextMenu.target
  closeContextMenu()
  if (!target || menuDisabled.value) return
  void copyUrl(target.url)
}

const openTransferDialog = (mode: TransferMode, target: ContextTarget) => {
  if (mode === 'checkout' && !target.isDirectory) return
  if (operationLocked.value) return
  closeContextMenu()
  const lastParent = readStorage(PARENT_STORAGE_KEY)
  transfer.mode = mode
  transfer.source = { ...target }
  transfer.form.revision = currentRevision.value === undefined ? '' : String(currentRevision.value)
  transfer.form.target = lastParent ? suggestLocalTarget(lastParent, target.url) : ''
  transfer.form.depth = 'infinity'
  transfer.form.ignoreExternals = false
  transfer.error = ''
  transfer.result = null
  transfer.lockedRequest = null
  transfer.completedTarget = ''
  transfer.loading = false
  openingWorkspace.value = false
  progress.clear()
  transfer.visible = true
}

const selectParentDirectory = async () => {
  if (transfer.loading || !transfer.source) return
  try {
    const selected = await open({
      directory: true,
      multiple: false,
      title: t('repository.selectParentDirectory'),
    })
    if (!selected || !transfer.source || !transfer.visible) return
    const parent = Array.isArray(selected) ? selected[0] : selected
    writeStorage(PARENT_STORAGE_KEY, parent)
    transfer.form.target = suggestLocalTarget(parent, transfer.source.url)
  } catch (err) {
    ElMessage.error(`${t('common.error')}：${formatError(err)}`)
  }
}

const beforeTransferClose = (done: () => void) => {
  if (transfer.loading) return
  done()
}

const closeTransferDialog = () => {
  if (transfer.loading) return
  transfer.visible = false
}

const onTransferClosed = () => {
  if (transfer.loading) return
  progress.clear()
  transfer.result = null
  transfer.error = ''
  transfer.lockedRequest = null
  transfer.completedTarget = ''
  transfer.source = null
  openingWorkspace.value = false
}

const isWorkingCopyLocked = (err: unknown) => /\bE(?:155004|155037)\b/.test(String(err))

const runTransfer = async (request: TransferRequest, cleanup = false) => {
  if (transfer.loading || workspaceStore.operationBusy) return
  transfer.loading = true
  workspaceStore.setOperationBusy(true)
  progress.clear()
  transfer.error = ''
  transfer.result = null
  transfer.completedTarget = ''
  transfer.lockedRequest = null
  let cleaning = cleanup
  try {
    if (cleanup) {
      const cleanupResult = await svnCleanup(request.target)
      if (!cleanupResult.success) throw new Error(cleanupResult.error || cleanupResult.output)
      cleaning = false
    }
    const channel = progress.start()
    const result = request.mode === 'export'
      ? await operation.run(options => svnExportUrl(
          request.sourceUrl,
          request.target,
          { revision: request.revision, depth: request.depth, ignoreExternals: request.ignoreExternals },
          { ...options, progress: channel },
        ))
      : await operation.run(options => svnCheckout(
          request.sourceUrl,
          request.target,
          request.revision,
          { ...options, progress: channel },
          undefined,
          { depth: request.depth, ignoreExternals: request.ignoreExternals },
        ))
    if (!result.success) throw new Error(result.error || result.output)
    transfer.result = { success: true, cancelled: false, output: result.output || '' }
    transfer.completedTarget = request.target
    if (request.mode === 'checkout') workspaceStore.rememberWorkspace(request.target)
    progress.finish('completed')
  } catch (err) {
    const cancelled = operationCancelled(err)
    progress.finish(cancelled ? 'cancelled' : 'failed')
    if (request.mode === 'checkout' && (cleaning || isWorkingCopyLocked(err))) {
      transfer.lockedRequest = { ...request }
    }
    const authKey = cancelled ? null : authFailureMessageKey(err, request.sourceUrl, credentialSubmitted.value)
    transfer.result = {
      success: false,
      cancelled,
      output: cancelled
        ? t('operation.cancelled')
        : authKey
          ? `${t('common.error')}：${t(authKey)}`
          : `${t('common.error')}：${formatError(err)}`,
    }
  } finally {
    workspaceStore.setOperationBusy(false)
    transfer.loading = false
  }
}

const startTransfer = async () => {
  if (transfer.loading || operationLocked.value || !transfer.source || transfer.result?.success) return
  transfer.error = ''
  transfer.result = null
  transfer.completedTarget = ''
  const parsed = parseRevisionValue(transfer.form.revision)
  if (!parsed.ok) {
    transfer.error = t('repository.invalidRevision')
    return
  }
  const target = transfer.form.target.trim()
  if (!target) {
    transfer.error = t('repository.targetRequired')
    return
  }
  if (transfer.mode === 'checkout' && !transfer.source.isDirectory) return
  const sourceUrl = transfer.source.url
  const configured = await saveInlineCredentials(sourceUrl)
  if (!configured.ok) {
    transfer.error = configured.message
    return
  }
  const request: TransferRequest = {
    mode: transfer.mode,
    sourceUrl,
    target,
    revision: parsed.revision,
    depth: transfer.form.depth,
    ignoreExternals: transfer.form.ignoreExternals,
  }
  await runTransfer(request)
}

const cleanupAndRetry = async () => {
  if (!transfer.lockedRequest || transfer.loading || workspaceStore.operationBusy) return
  await runTransfer({ ...transfer.lockedRequest }, true)
}

const transferDialogTitle = computed(() => t(
  transfer.mode === 'export' ? 'repository.exportTitle' : 'repository.checkoutTitle',
  { name: transfer.source?.name || '' },
))

const resultSummary = computed(() => {
  const result = transfer.result
  if (!result) return ''
  if (result.success) return t(transfer.mode === 'export' ? 'repository.successExport' : 'repository.successCheckout')
  return result.cancelled ? t('repository.cancelled') : t('repository.failed')
})

const resultTagType = computed<'success' | 'info' | 'danger'>(() => {
  const result = transfer.result
  if (!result) return 'info'
  if (result.success) return 'success'
  return result.cancelled ? 'info' : 'danger'
})

const resultTagLabel = computed(() => {
  const result = transfer.result
  if (!result) return ''
  if (result.success) return t('common.success')
  return result.cancelled ? t('repository.cancelled') : t('common.error')
})

const footerCloseLabel = computed(() => {
  if (transfer.result?.success) {
    return transfer.mode === 'checkout' ? t('repository.continueBrowsing') : t('repository.close')
  }
  return transfer.result ? t('repository.close') : t('repository.cancel')
})

const openExportFolder = async () => {
  const target = transfer.completedTarget || transfer.form.target.trim()
  if (!target) return
  try {
    await openWorkspaceTarget(target, 'explorer')
  } catch (err) {
    ElMessage.error(`${t('common.error')}：${formatError(err)}`)
  }
}

const openCheckedOutWorkspace = async () => {
  const target = transfer.completedTarget
  if (!target || openingWorkspace.value) return
  openingWorkspace.value = true
  try {
    const loaded = await loadWorkspace(target)
    if (!loaded) {
      ElMessage.error(workspaceStore.error || t('repository.failed'))
      return
    }
    transfer.visible = false
    await router.push({ name: 'workspace' })
  } catch (err) {
    ElMessage.error(`${t('common.error')}：${formatError(err)}`)
  } finally {
    openingWorkspace.value = false
  }
}

watch(
  () => [transfer.form.revision, transfer.form.target, transfer.form.depth, transfer.form.ignoreExternals],
  () => {
    if (transfer.loading) return
    transfer.lockedRequest = null
    transfer.error = ''
  },
  { flush: 'sync' },
)

onBeforeRouteLeave(() => !transfer.loading)

const handleDocumentKeydown = (event: KeyboardEvent) => {
  if (event.key === 'Escape') closeContextMenu()
}

onMounted(() => {
  document.addEventListener('click', closeContextMenu)
  document.addEventListener('contextmenu', closeContextMenu)
  document.addEventListener('scroll', closeContextMenu, true)
  document.addEventListener('keydown', handleDocumentKeydown)
  void loadSavedConnections()
})

onBeforeUnmount(() => {
  generation += 1
  document.removeEventListener('click', closeContextMenu)
  document.removeEventListener('contextmenu', closeContextMenu)
  document.removeEventListener('scroll', closeContextMenu, true)
  document.removeEventListener('keydown', handleDocumentKeydown)
})

defineExpose({ refresh: refreshRepository })
</script>

<style scoped>
.repository-view {
  display: flex;
  flex-direction: column;
  width: 100%;
  height: 100%;
  min-height: 0;
  background: var(--md-sys-color-surface-container-lowest);
}

.repository-card {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-height: 0;
  border-radius: 0;
  box-shadow: none;
  background: var(--md-sys-color-surface-container-lowest);
}

.repository-view .repository-card > :deep(.el-card__body) {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-height: 0;
  padding: 0;
  background: var(--md-sys-color-surface-container-lowest);
}

.repository-toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  padding: 8px 14px;
  background: var(--workbench-toolbar);
  border-bottom: 1px solid var(--workbench-border);
  flex-shrink: 0;
}

.repository-toolbar > .url-field {
  flex: 1 1 280px;
  min-width: 0;
}

.repository-toolbar > .revision-field {
  flex: 0 1 132px;
  min-width: 96px;
}

.toolbar-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
}

.repository-connections {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px 12px;
  padding: 8px 14px;
  border-bottom: 1px solid var(--workbench-border);
  background: var(--md-sys-color-surface-container-lowest);
  flex-shrink: 0;
}

.repository-connections-label {
  color: var(--md-sys-color-on-surface-variant);
  font-size: 12px;
  font-weight: 600;
  white-space: nowrap;
}

.saved-connections {
  width: min(420px, 100%);
  min-width: 180px;
  max-width: 100%;
}

.saved-connection-option {
  display: inline-block;
  max-width: 280px;
  overflow: hidden;
  text-overflow: ellipsis;
  vertical-align: bottom;
  white-space: nowrap;
}

.saved-connection-user {
  margin-left: 8px;
  color: var(--el-text-color-secondary);
  font-size: 12px;
}

.repository-connections .forget-connection {
  flex-shrink: 0;
}

.repository-connection-hint {
  flex: 1 1 220px;
  min-width: 0;
  color: var(--el-color-success);
  font-size: 11px;
  line-height: 1.4;
  overflow-wrap: anywhere;
}

.repository-credentials {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px 12px;
  padding: 8px 14px;
  border-bottom: 1px solid var(--workbench-border);
  background: var(--md-sys-color-surface-container-lowest);
  flex-shrink: 0;
}

.repository-credentials-label {
  color: var(--md-sys-color-on-surface-variant);
  font-size: 12px;
  font-weight: 600;
  white-space: nowrap;
}

.repository-credentials .svn-credential-fields {
  flex: 1 1 320px;
  max-width: 520px;
}

.repository-credentials-hint {
  flex: 1 1 260px;
  min-width: 0;
  color: var(--commit-muted);
  font-size: 11px;
  line-height: 1.4;
}

.repository-error {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 8px 14px;
  border-bottom: 1px solid var(--workbench-border);
  background: var(--el-color-danger-light-9);
  color: var(--el-color-danger);
  font-size: 12px;
  overflow-wrap: anywhere;
  flex-shrink: 0;
}

.repository-error > span {
  min-width: 0;
  overflow-wrap: anywhere;
}

.repository-breadcrumbs {
  display: flex;
  align-items: center;
  min-height: 34px;
  padding: 4px 14px;
  border-bottom: 1px solid var(--workbench-border);
  background: var(--md-sys-color-surface-container-lowest);
  flex-shrink: 0;
}

.breadcrumb-trail {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 2px;
  min-width: 0;
}

.breadcrumb-item {
  max-width: 220px;
  overflow: hidden;
  padding: 2px 6px;
  border: 0;
  border-radius: var(--app-radius-xs);
  background: transparent;
  color: var(--md-sys-color-on-surface-variant);
  font: inherit;
  font-size: 12px;
  text-overflow: ellipsis;
  white-space: nowrap;
  cursor: pointer;
}

.breadcrumb-item:hover:not(:disabled) {
  background: var(--workbench-hover);
  color: var(--md-sys-color-on-surface);
}

.breadcrumb-item.current {
  color: var(--md-sys-color-primary);
  font-weight: 600;
}

.breadcrumb-item:disabled {
  cursor: not-allowed;
  opacity: 0.6;
}

.breadcrumb-item:focus-visible {
  outline: 2px solid var(--md-sys-color-primary);
  outline-offset: 1px;
}

.breadcrumb-sep {
  color: var(--md-sys-color-outline);
  font-size: 12px;
}

.repository-guide {
  display: flex;
  flex: 1;
  align-items: center;
  justify-content: center;
  min-height: 0;
  padding: 24px;
}

.guide-icon {
  font-size: 56px;
  color: var(--md-sys-color-outline);
}

.repository-body {
  display: grid;
  grid-template-columns: minmax(200px, 280px) minmax(0, 1fr);
  flex: 1;
  min-height: 0;
  overflow: hidden;
}

.repository-tree-pane,
.repository-entries-pane {
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
}

.repository-tree-pane {
  border-right: 1px solid var(--workbench-border);
  background: var(--md-sys-color-surface-container-lowest);
}

.pane-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  min-height: 32px;
  padding: 4px 14px;
  background: var(--workbench-toolbar);
  border-bottom: 1px solid var(--workbench-border);
  flex-shrink: 0;
}

.pane-header .card-title {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  color: var(--commit-text);
}

.entries-current {
  min-width: 0;
  overflow: hidden;
  color: var(--commit-muted);
  font-size: 11px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.tree-scroll {
  flex: 1;
  min-height: 0;
  overflow: auto;
  padding: 4px 0;
}

.tree-node {
  display: flex;
  align-items: center;
  gap: 4px;
  min-height: 28px;
  padding-right: 8px;
  color: var(--md-sys-color-on-surface);
  font-size: 12px;
  cursor: pointer;
}

.tree-node:hover {
  background: var(--workbench-hover);
}

.tree-node.selected {
  background: color-mix(in srgb, var(--md-sys-color-primary) 10%, transparent);
}

.tree-node.current {
  background: var(--md-sys-color-primary-container);
  color: var(--md-sys-color-on-primary-container);
  font-weight: 600;
  box-shadow: inset 3px 0 var(--md-sys-color-primary);
}

.tree-node:focus-visible {
  outline: 2px solid var(--md-sys-color-primary);
  outline-offset: -2px;
}

.tree-toggle {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: 0 0 18px;
  width: 18px;
  height: 18px;
  padding: 0;
  border: 0;
  border-radius: 3px;
  background: transparent;
  color: var(--md-sys-color-on-surface-variant);
  font-size: 10px;
  cursor: pointer;
}

.tree-toggle:hover:not(:disabled) {
  background: var(--md-sys-state-hover);
}

.tree-toggle:disabled {
  cursor: default;
  opacity: 0.5;
}

.tree-toggle-spacer {
  flex: 0 0 18px;
  width: 18px;
}

.tree-chevron {
  line-height: 1;
}

.tree-node-icon {
  display: inline-flex;
  flex: 0 0 auto;
  align-items: center;
  color: var(--md-sys-color-primary);
  font-size: 16px;
}

.tree-node-name {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.tree-node-error {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 2px 8px 4px;
  color: var(--el-color-danger);
  font-size: 11px;
}

.tree-node-error > span {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.entries-content {
  position: relative;
  flex: 1;
  min-height: 0;
}

.entries-table {
  height: 100%;
}

.entries-table :deep(.el-table__body-wrapper) {
  min-height: 0;
}

.entry-name-cell {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  max-width: 100%;
}

.entry-name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.cell-ellipsis {
  display: block;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.entries-empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 8px;
  padding: 24px;
  color: var(--commit-muted);
}

.entries-empty .el-icon {
  font-size: 32px;
  color: var(--md-sys-color-outline);
}

.table-error {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 12px;
  height: 100%;
  padding: 24px;
  color: var(--el-color-danger);
  font-size: 12px;
  text-align: center;
  overflow-wrap: anywhere;
}

.repository-status {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px 14px;
  padding: 6px 14px;
  border-top: 1px solid var(--workbench-border);
  background: var(--workbench-toolbar);
  color: var(--commit-muted);
  font-size: 11px;
  flex-shrink: 0;
}

.repository-status .status-hint {
  margin-left: auto;
}

.repository-context-menu {
  position: fixed;
  z-index: 3000;
  min-width: 176px;
  padding: 4px;
  border: 1px solid var(--md-sys-color-outline-variant);
  border-radius: var(--app-radius-sm);
  background: var(--md-sys-color-surface-container);
  box-shadow: var(--app-shadow-floating);
}

.context-menu-item {
  display: flex;
  align-items: center;
  width: 100%;
  height: 30px;
  gap: 8px;
  padding: 0 10px;
  border: 0;
  border-radius: var(--app-radius-xs);
  background: transparent;
  color: var(--el-text-color-primary);
  font-size: var(--app-font-size-label);
  text-align: left;
  cursor: pointer;
}

.context-menu-item:hover:not(:disabled) {
  background: var(--el-fill-color);
}

.context-menu-item:disabled {
  color: var(--el-text-color-disabled);
  cursor: not-allowed;
  opacity: 0.7;
}

.context-menu-item .el-icon {
  color: var(--el-text-color-secondary);
}

.context-menu-item:disabled .el-icon {
  color: inherit;
}

.context-menu-item:focus-visible {
  outline: 2px solid var(--el-color-primary);
  outline-offset: -2px;
}

:global(.theme-dark) .repository-context-menu,
:global(.dark) .repository-context-menu {
  border-color: rgba(115, 115, 115, 0.2);
  background: var(--md-sys-color-surface-container);
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.34);
}

:global(.theme-dark) .context-menu-item,
:global(.dark) .context-menu-item {
  color: var(--md-sys-color-on-surface-variant);
}

:global(.theme-dark) .context-menu-item:hover:not(:disabled),
:global(.dark) .context-menu-item:hover:not(:disabled) {
  color: var(--md-sys-color-on-surface);
  background: var(--md-sys-color-surface-container-high);
}

.transfer-dialog-body {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.transfer-form :deep(.el-form-item) {
  margin-bottom: 14px;
}

.transfer-form :deep(.el-form-item:last-child) {
  margin-bottom: 0;
}

.transfer-form :deep(.el-form-item__label) {
  padding-bottom: 4px;
  line-height: 20px;
}

.source-url-input :deep(.el-input__inner) {
  font-size: 12px;
  color: var(--el-text-color-regular);
}

.depth-select {
  width: 100%;
}

.transfer-preparing {
  padding: 8px 0;
  color: var(--el-text-color-secondary);
  font-size: 12px;
}

.transfer-result {
  border: 1px solid var(--md-sys-color-outline-variant);
  border-radius: var(--app-radius-md);
  overflow: hidden;
}

.result-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 8px 12px;
  background: var(--el-fill-color-light);
  border-bottom: 1px solid var(--md-sys-color-outline-variant);
}

.result-title {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 13px;
}

.transfer-result.failed .result-title {
  color: var(--el-color-danger);
}

.output-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 6px 12px;
  background: var(--el-fill-color-lighter);
  border-bottom: 1px solid var(--md-sys-color-outline-variant);
}

.output-title {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  color: var(--el-text-color-regular);
  font-size: 12px;
  font-weight: 600;
}

.output-textarea :deep(.el-textarea__inner) {
  border: none;
  border-radius: 0;
  padding: 10px 12px;
  font-family: var(--app-font-family-mono);
  font-size: 12px;
}

.transfer-footer {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
}

.transfer-footer .el-button {
  margin-left: 0;
}

@media (max-width: 900px) {
  .repository-body {
    grid-template-columns: minmax(0, 1fr);
    grid-template-rows: minmax(120px, 32%) minmax(0, 1fr);
  }

  .repository-tree-pane {
    border-right: 0;
    border-bottom: 1px solid var(--workbench-border);
  }
}

@media (max-width: 640px) {
  .repository-toolbar {
    padding: 8px;
  }

  .repository-toolbar > .revision-field {
    flex: 1 1 100px;
  }

  .repository-breadcrumbs {
    padding: 4px 8px;
  }

  .repository-status {
    padding: 6px 8px;
  }

  .repository-status .status-hint {
    margin-left: 0;
    flex-basis: 100%;
  }

  .transfer-footer {
    flex-direction: column-reverse;
    align-items: stretch;
  }

  .transfer-footer .el-button {
    width: 100%;
  }
}
</style>

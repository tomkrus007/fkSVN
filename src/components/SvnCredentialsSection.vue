<template>
  <div class="svn-credentials">
    <p class="svn-credentials-hint">{{ $t('svnAuth.credentialsHint') }}</p>

    <el-alert
      v-if="loadError"
      :title="loadError"
      type="error"
      show-icon
      :closable="false"
      class="svn-credentials-error"
    />

    <div class="svn-credentials-toolbar">
      <el-button type="primary" size="small" :disabled="loading || submitting" @click="openAdd">
        <el-icon><Plus /></el-icon>
        <span>{{ $t('svnAuth.add') }}</span>
      </el-button>
    </div>

    <div
      v-if="editorVisible"
      class="svn-credentials-editor"
      role="group"
      :aria-label="editorTitle"
    >
      <h4 class="svn-credentials-editor-title">{{ editorTitle }}</h4>

      <div class="svn-credentials-editor-fields">
        <div class="svn-credentials-field svn-credentials-server-field">
          <span class="svn-credentials-field-label">{{ $t('svnAuth.server') }}</span>
          <el-input
            v-model="form.server"
            class="svn-credential-server-input"
            :readonly="formMode === 'edit'"
            :disabled="submitting"
            :placeholder="$t('svnAuth.serverPlaceholder')"
            :aria-label="$t('svnAuth.server')"
            autocomplete="off"
            @keyup.enter="handleSubmit"
          />
        </div>

        <div class="svn-credentials-field">
          <span class="svn-credentials-field-label">{{ $t('svnAuth.username') }}</span>
          <el-input
            v-model="form.username"
            class="credential-username"
            :readonly="formMode === 'edit'"
            :disabled="submitting"
            :placeholder="$t('svnAuth.username')"
            :aria-label="$t('svnAuth.username')"
            autocomplete="username"
            @keyup.enter="handleSubmit"
          />
        </div>

        <div class="svn-credentials-field">
          <span class="svn-credentials-field-label">{{ $t('svnAuth.password') }}</span>
          <el-input
            v-model="form.password"
            class="credential-password"
            type="password"
            :disabled="submitting"
            :placeholder="$t('svnAuth.password')"
            :aria-label="$t('svnAuth.password')"
            autocomplete="current-password"
            show-password
            @keyup.enter="handleSubmit"
          />
        </div>
      </div>

      <p v-if="formMode === 'edit'" class="svn-credentials-editor-hint svn-credentials-edit-hint">
        {{ $t('svnAuth.editPasswordHint') }}
      </p>
      <p class="svn-credentials-editor-hint">{{ $t('svnAuth.sessionHint') }}</p>

      <div v-if="formError" class="svn-credentials-form-error" role="alert">
        {{ formError }}
      </div>

      <div class="svn-credentials-editor-actions">
        <el-button
          type="primary"
          size="small"
          class="svn-credential-submit"
          :loading="submitting"
          :disabled="submitting"
          @click="handleSubmit"
        >
          {{ $t('svnAuth.save') }}
        </el-button>
        <el-button
          size="small"
          class="svn-credential-cancel"
          :disabled="submitting"
          @click="closeEditor"
        >
          {{ $t('common.cancel') }}
        </el-button>
      </div>
    </div>

    <div v-if="loading && !credentials.length" class="svn-credentials-state">
      {{ $t('common.loading') }}
    </div>
    <div v-else-if="!credentials.length" class="svn-credentials-state">
      {{ $t('svnAuth.empty') }}
    </div>
    <ul v-else class="svn-credentials-list">
      <li
        v-for="credential in credentials"
        :key="credentialKey(credential)"
        class="svn-credential-item"
      >
        <div class="svn-credential-info">
          <div class="svn-credential-identity">
            <code class="svn-credential-server">{{ credential.server }}</code>
            <el-tag v-if="credential.remembered" size="small" type="success" class="svn-credential-remembered">
              {{ $t('svnAuth.remembered') }}
            </el-tag>
          </div>
          <span class="svn-credential-username">{{ credential.username }}</span>
        </div>
        <div class="svn-credential-actions">
          <el-button
            size="small"
            class="svn-credential-edit"
            :disabled="submitting || removingKey !== null"
            @click="openEdit(credential)"
          >
            <el-icon><Edit /></el-icon>
            <span>{{ $t('svnAuth.edit') }}</span>
          </el-button>
          <el-button
            size="small"
            type="danger"
            plain
            class="svn-credential-remove"
            :disabled="submitting || removingKey !== null"
            :loading="removingKey === credentialKey(credential)"
            @click="handleRemove(credential)"
          >
            <el-icon><Delete /></el-icon>
            <span>{{ $t('svnAuth.remove') }}</span>
          </el-button>
        </div>
      </li>
    </ul>
  </div>
</template>

<script setup lang="ts">
import { computed, onActivated, onMounted, reactive, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { ElMessage } from 'element-plus/es/components/message/index'
import {
  configureSvnCredential,
  listSvnCredentials,
  normalizeCredentialServer,
  removeSvnCredential,
  type SvnCredentialInfo,
} from '@/api/svnAuth'

const { t } = useI18n()

const credentials = ref<SvnCredentialInfo[]>([])
const loading = ref(false)
const loadError = ref('')
const removingKey = ref<string | null>(null)

const editorVisible = ref(false)
const formMode = ref<'add' | 'edit'>('add')
const submitting = ref(false)
const formError = ref('')
const form = reactive({
  server: '',
  username: '',
  password: '',
})

const editorTitle = computed(() => (
  formMode.value === 'edit' ? t('svnAuth.editTitle') : t('svnAuth.addTitle')
))

function credentialKey(credential: SvnCredentialInfo) {
  return `${credential.server}\u0000${credential.username}`
}

async function loadCredentials() {
  if (loading.value) return
  loading.value = true
  try {
    const list = await listSvnCredentials()
    credentials.value = Array.isArray(list)
      ? list.map(item => ({
          server: item.server,
          username: item.username,
          ...(typeof item.remembered === 'boolean' ? { remembered: item.remembered } : {}),
        }))
      : []
    loadError.value = ''
  } catch (error) {
    loadError.value = String(error)
  } finally {
    loading.value = false
  }
}

function hideEditor() {
  editorVisible.value = false
  form.password = ''
  formError.value = ''
}

function openAdd() {
  if (submitting.value) return
  formMode.value = 'add'
  form.server = ''
  form.username = ''
  form.password = ''
  formError.value = ''
  editorVisible.value = true
}

function openEdit(credential: SvnCredentialInfo) {
  if (submitting.value) return
  formMode.value = 'edit'
  form.server = credential.server
  form.username = credential.username
  form.password = ''
  formError.value = ''
  editorVisible.value = true
}

function closeEditor() {
  if (submitting.value) return
  hideEditor()
}

function upsertCredential(credential: SvnCredentialInfo) {
  const entry: SvnCredentialInfo = {
    server: credential.server,
    username: credential.username,
    ...(typeof credential.remembered === 'boolean' ? { remembered: credential.remembered } : {}),
  }
  const key = credentialKey(entry)
  const index = credentials.value.findIndex((item: SvnCredentialInfo) => credentialKey(item) === key)
  if (index >= 0) {
    credentials.value.splice(index, 1, entry)
  } else {
    credentials.value.push(entry)
  }
}

async function handleSubmit() {
  if (submitting.value) return
  formError.value = ''

  let server: string
  try {
    server = normalizeCredentialServer(form.server)
  } catch {
    formError.value = t('svnAuth.invalidServer')
    return
  }

  if (/[\r\n\0]/.test(form.username) || /[\r\n\0]/.test(form.password)) {
    formError.value = t('svnAuth.invalidCharacters')
    return
  }

  const username = form.username.trim()
  const password = form.password
  if (!username || !password) {
    formError.value = t('svnAuth.required')
    return
  }

  submitting.value = true
  try {
    const saved = await configureSvnCredential(server, username, password)
    upsertCredential(saved)
    hideEditor()
    ElMessage.success(t('svnAuth.saved'))
  } catch (error) {
    formError.value = error instanceof Error ? (error.message || String(error)) : String(error)
  } finally {
    submitting.value = false
  }
}

async function handleRemove(credential: SvnCredentialInfo) {
  if (removingKey.value !== null || submitting.value) return
  const key = credentialKey(credential)
  removingKey.value = key
  try {
    await removeSvnCredential(credential.server, credential.username)
    credentials.value = credentials.value.filter((item: SvnCredentialInfo) => credentialKey(item) !== key)
    if (
      editorVisible.value
      && formMode.value === 'edit'
      && credentialKey({ server: form.server, username: form.username }) === key
    ) {
      hideEditor()
    }
    ElMessage.success(t('svnAuth.removed'))
  } catch (error) {
    ElMessage.error(String(error))
  } finally {
    removingKey.value = null
  }
}

onMounted(loadCredentials)
onActivated(loadCredentials)
</script>

<style scoped>
.svn-credentials {
  width: 520px;
  max-width: 100%;
  min-width: 0;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: var(--app-spacing-sm);
}

.svn-credentials-hint {
  margin: 0;
  color: var(--el-text-color-secondary);
  font-size: var(--app-font-size-sm);
  line-height: 1.5;
  overflow-wrap: anywhere;
}

.svn-credentials-error {
  width: 100%;
  overflow-wrap: anywhere;
}

.svn-credentials-toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--app-spacing-sm);
}

.svn-credentials-editor {
  width: 100%;
  min-width: 0;
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  gap: var(--app-spacing-sm);
  padding: var(--app-spacing-md);
  border: 1px solid var(--el-border-color-lighter);
  border-radius: var(--app-radius-sm);
  background: var(--md-sys-color-surface-container-low);
}

.svn-credentials-editor-title {
  margin: 0;
  color: var(--el-text-color-primary);
  font-size: var(--app-font-size-sm);
  font-weight: var(--app-font-weight-bold);
  line-height: 1.4;
  overflow-wrap: anywhere;
}

.svn-credentials-editor-fields {
  width: 100%;
  min-width: 0;
  display: flex;
  flex-wrap: wrap;
  gap: var(--app-spacing-sm);
}

.svn-credentials-field {
  min-width: 0;
  flex: 1 1 180px;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.svn-credentials-server-field {
  flex-basis: 100%;
}

.svn-credentials-field-label {
  color: var(--el-text-color-secondary);
  font-size: var(--app-font-size-xs);
  line-height: 1.3;
}

.svn-credentials-editor-hint {
  margin: 0;
  color: var(--el-text-color-secondary);
  font-size: var(--app-font-size-sm);
  line-height: 1.5;
  overflow-wrap: anywhere;
}

.svn-credentials-form-error {
  color: var(--el-color-danger);
  font-size: var(--app-font-size-sm);
  line-height: 1.5;
  overflow-wrap: anywhere;
}

.svn-credentials-editor-actions {
  display: flex;
  flex-wrap: wrap;
  gap: var(--app-spacing-sm);
}

.svn-credentials-state {
  width: 100%;
  padding: var(--app-spacing-md);
  border: 1px dashed var(--el-border-color);
  border-radius: var(--app-radius-sm);
  color: var(--el-text-color-secondary);
  font-size: var(--app-font-size-sm);
  line-height: 1.5;
  text-align: center;
  box-sizing: border-box;
}

.svn-credentials-list {
  width: 100%;
  margin: 0;
  padding: 0;
  list-style: none;
  display: flex;
  flex-direction: column;
  gap: var(--app-spacing-sm);
}

.svn-credential-item {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--app-spacing-sm);
  padding: var(--app-spacing-sm) var(--app-spacing-md);
  border: 1px solid var(--el-border-color-lighter);
  border-radius: var(--app-radius-sm);
  background: var(--md-sys-color-surface-container-low);
  min-width: 0;
  box-sizing: border-box;
}

.svn-credential-info {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
  flex: 1 1 180px;
}

.svn-credential-identity {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  min-width: 0;
}

.svn-credential-server {
  font-size: var(--app-font-size-sm);
  overflow-wrap: anywhere;
  word-break: break-all;
}

.svn-credential-username {
  color: var(--el-text-color-secondary);
  font-size: var(--app-font-size-sm);
  overflow-wrap: anywhere;
}

.svn-credential-actions {
  display: flex;
  flex-wrap: wrap;
  gap: var(--app-spacing-xs, 6px);
  flex-shrink: 0;
}

@media (max-width: 640px) {
  .svn-credentials-field {
    flex-basis: 100%;
  }

  .svn-credential-item {
    align-items: stretch;
  }

  .svn-credential-actions {
    width: 100%;
    justify-content: flex-end;
  }
}
</style>

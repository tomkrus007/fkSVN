<template>
  <div class="svn-credential-fields">
    <el-input
      :model-value="username"
      :aria-label="$t('svnAuth.username')"
      :placeholder="$t('svnAuth.username')"
      :disabled="disabled"
      autocomplete="username"
      class="credential-username"
      @update:model-value="emit('update:username', $event)"
    />
    <el-input
      :model-value="password"
      type="password"
      :aria-label="$t('svnAuth.password')"
      :placeholder="$t('svnAuth.password')"
      :disabled="disabled"
      autocomplete="current-password"
      class="credential-password"
      @update:model-value="emit('update:password', $event)"
    />
  </div>
</template>

<script setup lang="ts">
defineProps<{
  username: string
  password: string
  disabled?: boolean
}>()

const emit = defineEmits<{
  (event: 'update:username', value: string): void
  (event: 'update:password', value: string): void
}>()
</script>

<style scoped>
.svn-credential-fields {
  display: flex;
  gap: var(--app-spacing-sm, 8px);
  width: 100%;
  min-width: 0;
}

.svn-credential-fields > * {
  flex: 1 1 150px;
  min-width: 0;
}

@media (max-width: 560px) {
  .svn-credential-fields {
    flex-wrap: wrap;
  }
}
</style>

<script setup lang="ts">
import { onLaunch } from '@dcloudio/uni-app'
import { initPwa } from '@/services/pwa'
import { useSessionStore } from '@/stores/sessions'
import { useSettingsStore } from '@/stores/settings'

onLaunch(() => {
  const settingsStore = useSettingsStore()
  settingsStore.load()

  const sessionStore = useSessionStore()
  void sessionStore.ensureReady()

  initPwa()
})
</script>

<style>
@import './styles/theme.css';
</style>

<script setup lang="ts">
type TabKey = 'home' | 'history' | 'stats' | 'settings'

interface TabItem {
  key: TabKey
  label: string
  url: string
}

const props = defineProps<{
  active: TabKey
}>()

const items: TabItem[] = [
  { key: 'home', label: '首页', url: '/pages/index/index' },
  { key: 'history', label: '记录', url: '/pages/history/history' },
  { key: 'stats', label: '统计', url: '/pages/stats/stats' },
  { key: 'settings', label: '设置', url: '/pages/settings/settings' },
]

function go(item: TabItem) {
  if (item.key === props.active) return
  uni.reLaunch({ url: item.url })
}
</script>

<template>
  <view class="tabbar">
    <view class="tabbar-inner">
      <view
        v-for="item in items"
        :key="item.key"
        class="tab-item"
        :class="{ 'is-active': item.key === active }"
        @tap="go(item)"
      >
        <text class="tab-label">{{ item.label }}</text>
      </view>
    </view>
  </view>
</template>

<style scoped>
.tabbar {
  position: fixed;
  left: 0;
  right: 0;
  bottom: 0;
  z-index: 50;
  padding-bottom: env(safe-area-inset-bottom);
  background-color: var(--tab-bg);
  border-top: 1px solid var(--line);
  backdrop-filter: blur(20px);
  -webkit-backdrop-filter: blur(20px);
}

.tabbar-inner {
  display: flex;
  align-items: center;
  gap: 6px;
  width: 100%;
  max-width: 560px;
  height: 66px;
  margin: 0 auto;
  padding: 9px 14px;
  box-sizing: border-box;
}

.tab-item {
  flex: 1;
  display: flex;
  align-items: center;
  justify-content: center;
  height: 46px;
  border-radius: 15px;
  color: var(--muted);
  font-size: 14px;
  font-weight: 550;
  letter-spacing: 0.04em;
  cursor: pointer;
  user-select: none;
  transition: background-color 0.18s ease, color 0.18s ease, transform 0.12s ease;
}

.tab-item:active {
  transform: scale(0.96);
}

.tab-item.is-active {
  background-color: var(--brand);
  color: var(--on-brand);
  font-weight: 700;
  box-shadow: 0 8px 18px rgba(23, 63, 53, 0.18);
}

.theme-dark .tab-item.is-active,
.theme-contrast .tab-item.is-active {
  box-shadow: none;
}
</style>

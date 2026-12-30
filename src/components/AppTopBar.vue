<script setup lang="ts">
withDefaults(
  defineProps<{
    title: string
    back?: boolean
  }>(),
  { back: true },
)

const emit = defineEmits<{
  (event: 'back'): void
}>()
</script>

<template>
  <view class="topbar">
    <view class="topbar-inner">
      <view class="topbar-side">
        <view v-if="back" class="topbar-back" @tap="emit('back')">
          <view class="chevron-left"></view>
        </view>
      </view>
      <text class="topbar-title">{{ title }}</text>
      <view class="topbar-side topbar-side--right">
        <slot name="right" />
      </view>
    </view>
  </view>
</template>

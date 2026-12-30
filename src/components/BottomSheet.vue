<script setup lang="ts">
const props = withDefaults(
  defineProps<{
    visible: boolean
    title?: string
    closable?: boolean
  }>(),
  { title: '', closable: true },
)

const emit = defineEmits<{
  (event: 'close'): void
}>()

function onMaskTap() {
  if (props.closable) emit('close')
}
</script>

<template>
  <view v-if="visible" class="sheet-root">
    <view class="sheet-mask" @tap="onMaskTap"></view>
    <view class="sheet-panel" @tap.stop>
      <view class="sheet-handle"></view>
      <view v-if="title || closable" class="sheet-head">
        <text class="sheet-title">{{ title }}</text>
        <view v-if="closable" class="sheet-close" @tap="emit('close')">
          <text>关闭</text>
        </view>
      </view>
      <view class="sheet-body">
        <slot />
      </view>
    </view>
  </view>
</template>

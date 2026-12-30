<script setup lang="ts">
import BottomSheet from './BottomSheet.vue'

withDefaults(
  defineProps<{
    visible: boolean
    title: string
    message?: string
    cancelText?: string
    confirmText?: string
    danger?: boolean
    showCancel?: boolean
  }>(),
  {
    message: '',
    cancelText: '取消',
    confirmText: '确定',
    danger: false,
    showCancel: true,
  },
)

const emit = defineEmits<{
  (event: 'cancel'): void
  (event: 'confirm'): void
}>()
</script>

<template>
  <BottomSheet :visible="visible" :closable="false">
    <view class="dialog">
      <text class="dialog-title">{{ title }}</text>
      <text v-if="message" class="dialog-message">{{ message }}</text>
      <view class="dialog-actions">
        <button v-if="showCancel" class="btn btn-ghost dialog-btn" @tap="emit('cancel')">
          {{ cancelText }}
        </button>
        <button
          class="btn dialog-btn"
          :class="danger ? 'btn-danger-solid' : 'btn-primary'"
          @tap="emit('confirm')"
        >
          {{ confirmText }}
        </button>
      </view>
    </view>
  </BottomSheet>
</template>

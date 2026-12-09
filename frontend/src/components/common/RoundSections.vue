<template>
  <nav class="round-nav" :aria-label="label">
    <button
      v-for="section in sections"
      :key="section.key"
      type="button"
      :aria-pressed="modelValue === section.key"
      @click="$emit('update:modelValue', section.key)"
    >{{ section.label }}</button>
  </nav>
</template>

<script setup lang="ts" generic="Section extends string">
defineProps<{ modelValue: Section; sections: ReadonlyArray<{ key: Section; label: string }>; label: string }>()
defineEmits<{ 'update:modelValue': [key: Section] }>()
</script>

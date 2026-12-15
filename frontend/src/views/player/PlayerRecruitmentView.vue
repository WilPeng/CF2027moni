<template>
  <RecruitmentPanel :key="`${roundId}:${auth.currentUser?.id}`" :round-id="roundId" />
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useRoute } from 'vue-router'
import RecruitmentPanel from '../../components/common/RecruitmentPanel.vue'
import { useAuthStore } from '../../stores/authStore'

const route = useRoute()
const auth = useAuthStore()
const roundId = computed(() => `round-${route.params.round}`)
</script>

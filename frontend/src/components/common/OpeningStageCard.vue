<template>
  <div class="opening-card" :class="{ flipped }">
    <div class="card-turn">
      <div class="card-face card-back" :aria-hidden="flipped">
        <span>{{ keyword }}</span>
      </div>
      <div class="card-face card-front" :aria-hidden="!flipped">
        <img v-if="photo" :src="photo" decoding="async" alt="">
        <strong>{{ name }}</strong>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
defineProps<{ keyword: string; name?: string; photo?: string; flipped?: boolean }>()
</script>

<style scoped>
.opening-card { position: relative; aspect-ratio: var(--opening-card-ratio, 9 / 16); perspective: 900px; }
.card-turn { position: absolute; inset: 0; transform-style: preserve-3d; transition: transform 820ms cubic-bezier(.36,.03,.19,1); }
.flipped .card-turn { transform: rotateY(180deg); }
.card-face {
  position: absolute; inset: 0; overflow: hidden; border-radius: 12px; backface-visibility: hidden;
  border: 1px solid #aa9363; box-shadow: inset 0 0 0 1px #e6ca871a, 0 4px 16px #02070a65;
}
.card-back {
  display: grid; place-items: center; padding: 8px; text-align: center; isolation: isolate;
  background:
    linear-gradient(135deg, transparent 47%, #cbb7801e 49%, #cbb78030 50%, transparent 52%),
    radial-gradient(ellipse at 42% 60%, #24494e, #112632 62%, #091823);
  color: #fbecd2; font-weight: 750; line-height: 1.24; overflow-wrap: anywhere;
}
.card-back::before, .card-back::after {
  content: ''; position: absolute; z-index: -1; width: 52%; aspect-ratio: 1; pointer-events: none;
  border: 1px solid #d5bc7950; transform: rotate(45deg); border-radius: 12%;
}
.card-back::before { top: -54%; right: -9%; }
.card-back::after { bottom: -57%; left: -9%; }
.card-front { transform: rotateY(180deg); background: #10232b; }
.card-front img { width: 100%; height: 100%; display: block; object-fit: contain; }
.card-front strong {
  position: absolute; display: block; inset: auto 0 0; padding: 1em .45em .35em;
  color: #fff3da; background: linear-gradient(transparent, #07141be8 60%);
  font-size: inherit; text-align: center; overflow-wrap: anywhere; line-height: 1.25;
}
@media (prefers-reduced-motion: reduce) { .card-turn { transition: none; } }
</style>

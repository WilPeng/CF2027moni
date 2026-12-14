import { onBeforeUnmount, onMounted, type Ref } from 'vue'

const magnetRange = 100
const tiltLimit = 12
const trailSpacing = 5

function toggleEffect(previous: HTMLElement | null, current: HTMLElement | null) {
  if (previous === current) return current
  previous?.removeAttribute('data-pointer-active')
  current?.setAttribute('data-pointer-active', '')
  return current
}

export function usePointerEffects(root: Ref<HTMLElement | null>) {
  let dispose: (() => void) | undefined

  onMounted(() => {
    const surface = root.value
    if (!surface) return

    const motion = window.matchMedia('(any-hover: hover) and (any-pointer: fine) and (prefers-reduced-motion: no-preference)')
    const trail = surface.querySelector<HTMLElement>('[data-pointer-trail]')
    const trailPanel = trail?.closest('[data-pointer-light]')
    const dots = Array.from(trail?.querySelectorAll<HTMLElement>('i') ?? [])
    const animations: Animation[] = []
    let dotIndex = 0
    let lastPoint: { x: number; y: number } | null = null
    let activeLight: HTMLElement | null = null
    let activeTilt: HTMLElement | null = null
    let activeMagnet: HTMLElement | null = null
    let frame = 0
    let pending: PointerEvent | null = null

    function drawTrail(light: HTMLElement | null, x: number, y: number) {
      if (light !== trailPanel || !dots.length) {
        lastPoint = null
        return
      }

      const start = lastPoint ?? { x, y }
      const dx = x - start.x
      const dy = y - start.y
      const distance = Math.hypot(dx, dy)
      if (lastPoint && distance < trailSpacing) return

      const count = Math.max(1, Math.min(7, Math.floor(distance / trailSpacing)))
      for (let step = count - 1; step >= 0; step--) {
        const ratio = distance ? Math.max(0, 1 - step * trailSpacing / distance) : 1
        const dot = dots[dotIndex]!
        animations[dotIndex]?.cancel()
        dot.style.left = `${start.x + dx * ratio}px`
        dot.style.top = `${start.y + dy * ratio}px`
        animations[dotIndex] = dot.animate([
          { opacity: 0.82, scale: 1 },
          { opacity: 0, scale: 0.25 },
        ], { duration: 300, delay: (count - 1 - step) * 9, easing: 'ease-out' })
        dotIndex = (dotIndex + 1) % dots.length
      }
      lastPoint = { x, y }
    }

    function updatePointer() {
      frame = 0
      const event = pending
      pending = null
      if (!event || !(event.target instanceof Element)) return

      const { clientX, clientY, target } = event
      const light = target.closest<HTMLElement>('[data-pointer-light]')
      const tilt = target.closest<HTMLElement>('[data-pointer-tilt]')
      const magnet = root.value?.querySelector<HTMLElement>('[data-pointer-magnet]')

      if (light) {
        const rect = light.getBoundingClientRect()
        const x = clientX - rect.left
        const y = clientY - rect.top
        light.style.setProperty('--pointer-x', `${x}px`)
        light.style.setProperty('--pointer-y', `${y}px`)
        drawTrail(light, x, y)
      } else {
        lastPoint = null
      }
      activeLight = toggleEffect(activeLight, light)

      if (tilt) {
        const rect = tilt.getBoundingClientRect()
        const x = Math.max(-1, Math.min(1, (clientX - rect.left) / rect.width * 2 - 1))
        const y = Math.max(-1, Math.min(1, (clientY - rect.top) / rect.height * 2 - 1))
        tilt.style.setProperty('--tilt-x', `${-y * tiltLimit}deg`)
        tilt.style.setProperty('--tilt-y', `${x * tiltLimit}deg`)
      }
      activeTilt = toggleEffect(activeTilt, tilt)

      let nearMagnet = null
      if (magnet) {
        const rect = magnet.getBoundingClientRect()
        const dx = clientX - (rect.left + rect.width / 2)
        const dy = clientY - (rect.top + rect.height / 2)
        const distance = Math.hypot(Math.max(0, Math.abs(dx) - rect.width / 2), Math.max(0, Math.abs(dy) - rect.height / 2))
        if (distance <= magnetRange) {
          magnet.style.setProperty('--magnet-x', `${dx * 0.3}px`)
          magnet.style.setProperty('--magnet-y', `${dy * 0.3}px`)
          nearMagnet = magnet
        }
      }
      activeMagnet = toggleEffect(activeMagnet, nearMagnet)
    }

    function move(event: PointerEvent) {
      if (!motion.matches) return
      if (event.pointerType !== 'mouse') {
        reset()
        return
      }
      pending = event
      if (!frame) frame = requestAnimationFrame(updatePointer)
    }

    function reset() {
      cancelAnimationFrame(frame)
      frame = 0
      pending = null
      lastPoint = null
      activeLight = toggleEffect(activeLight, null)
      activeTilt = toggleEffect(activeTilt, null)
      activeMagnet = toggleEffect(activeMagnet, null)
    }

    surface.addEventListener('pointermove', move, { passive: true })
    surface.addEventListener('pointerleave', reset)
    surface.addEventListener('pointercancel', reset)
    window.addEventListener('blur', reset)
    document.addEventListener('scroll', reset, { capture: true, passive: true })
    motion.addEventListener('change', reset)
    dispose = () => {
      reset()
      animations.forEach(animation => animation.cancel())
      surface.removeEventListener('pointermove', move)
      surface.removeEventListener('pointerleave', reset)
      surface.removeEventListener('pointercancel', reset)
      window.removeEventListener('blur', reset)
      document.removeEventListener('scroll', reset, true)
      motion.removeEventListener('change', reset)
    }
  })

  onBeforeUnmount(() => dispose?.())
}

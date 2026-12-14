<script setup>
/**
 * "View in AR" popover of the 3D viewer (VISUAL ONLY). Opens the shown sunroom in AR:
 *  - iPhone / iPad: Apple AR Quick Look with a USDZ made in the browser (prepared when the popover
 *    opens, so the tap that opens Quick Look is a plain link click);
 *  - Android (Chrome, ARCore): a WebXR session (sunroom/arSession.js) with its overlay buttons;
 *  - anywhere: .glb / .usdz downloads (e.g. to send to a phone).
 * The AR copy is built on demand by the viewer (`build`), from what is on screen; nothing is stored.
 */
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { disposeArModel, downloadBlob, exportGlb, exportUsdz, openQuickLook, supportsQuickLook, supportsWebXrAr } from '../sunroom/arExport.js'
import { TABLETOP, startArSession } from '../sunroom/arSession.js'

const props = defineProps({
  /** (opts) => buildArModel(model, opts) result, or null when nothing can be shown */
  build: { type: Function, required: true },
  /** bumped by the viewer whenever the shown model changes (layout, layers, finish) */
  revision: { type: Number, default: 0 },
  /** reason AR is unavailable right now (exploded / isolated view), or '' */
  blocked: { type: String, default: '' },
})
const emit = defineEmits(['close', 'session'])

const quickLook = supportsQuickLook()
const secure = typeof window !== 'undefined' && window.isSecureContext
const webxr = ref(false)
const checking = ref(true)
const busy = ref('') // 'xr' | 'glb' | 'usdz'
const error = ref('')

// ---- Quick Look (iOS): USDZ prepared ahead of the tap -------------------------------------
const usdz = ref({ state: 'idle', url: '' }) // idle | busy | ready | error
let usdzToken = 0
function revokeUsdz() {
  if (usdz.value.url) URL.revokeObjectURL(usdz.value.url)
  usdz.value = { state: 'idle', url: '' }
}
async function prepareUsdz() {
  const token = ++usdzToken
  revokeUsdz()
  if (props.blocked) return
  const ar = props.build()
  if (!ar) {
    usdz.value = { state: 'error', url: '' }
    return
  }
  usdz.value = { state: 'busy', url: '' }
  try {
    const blob = await exportUsdz(ar)
    if (token !== usdzToken) return // the model changed meanwhile: a newer one is on its way
    usdz.value = { state: 'ready', url: URL.createObjectURL(blob) }
  } catch (e) {
    console.error('AR (USDZ) export failed', e)
    if (token === usdzToken) usdz.value = { state: 'error', url: '' }
  } finally {
    disposeArModel(ar)
  }
}
function viewQuickLook() {
  if (usdz.value.state === 'ready') openQuickLook(usdz.value.url)
}

// ---- WebXR (Android) -----------------------------------------------------------------------
const overlay = ref(null)
const xrState = ref('') // '' | scanning | aim | placed
const tabletop = ref(false)
let xr = null
const xrMessage = computed(
  () =>
    ({
      scanning: 'Move your phone slowly to find the floor',
      aim: 'Tap to place the sunroom',
      placed: '',
    })[xrState.value] ?? '',
)

async function startXr() {
  if (busy.value || xr) return
  error.value = ''
  const ar = props.build({ compact: false }) // fast: requestSession must follow the tap closely
  if (!ar) {
    error.value = 'Nothing is shown to view in AR.'
    return
  }
  busy.value = 'xr'
  tabletop.value = false
  overlay.value.classList.add('on') // the overlay root must be displayed when the session starts
  try {
    xr = await startArSession(ar, overlay.value, {
      onState: (s) => (xrState.value = s),
      onEnd: () => {
        xr = null
        xrState.value = ''
        overlay.value?.classList.remove('on')
        disposeArModel(ar)
        emit('session', false)
      },
    })
    emit('session', true)
  } catch (e) {
    console.error('AR session failed', e)
    overlay.value.classList.remove('on')
    disposeArModel(ar)
    error.value = e?.name === 'NotSupportedError' ? 'This device cannot start AR.' : 'AR could not start. Allow camera access and try again.'
  } finally {
    busy.value = ''
  }
}
function toggleTabletop() {
  tabletop.value = !tabletop.value
  xr?.setScale(tabletop.value ? 1 / TABLETOP : 1)
}

// ---- Downloads ----------------------------------------------------------------------------
async function download(kind) {
  if (busy.value) return
  error.value = ''
  const ar = props.build()
  if (!ar) {
    error.value = 'Nothing is shown to export.'
    return
  }
  busy.value = kind
  try {
    const blob = kind === 'glb' ? await exportGlb(ar) : await exportUsdz(ar)
    downloadBlob(blob, `sunroom.${kind}`)
  } catch (e) {
    console.error('AR export failed', e)
    error.value = 'The model could not be exported.'
  } finally {
    disposeArModel(ar)
    busy.value = ''
  }
}

onMounted(async () => {
  if (quickLook) prepareUsdz()
  webxr.value = await supportsWebXrAr()
  checking.value = false
})
watch(
  () => [props.revision, props.blocked],
  () => {
    if (quickLook) prepareUsdz()
  },
)
onBeforeUnmount(() => {
  usdzToken++
  revokeUsdz()
  xr?.end()
})
</script>

<template>
  <div class="ar-pop" role="group" aria-label="View in AR">
    <div class="ar-head">
      <span>View in AR</span>
      <button class="ar-x" aria-label="Close" @click="emit('close')">
        <span class="material-icons" aria-hidden="true">close</span>
      </button>
    </div>

    <p v-if="blocked" class="ar-note warn">{{ blocked }}</p>
    <template v-else>
      <button v-if="webxr" class="ar-main" :disabled="!!busy" @click="startXr">
        <span class="material-icons" aria-hidden="true">view_in_ar</span>
        {{ busy === 'xr' ? 'Starting…' : 'View in your space' }}
      </button>
      <button v-else-if="quickLook" class="ar-main" :disabled="usdz.state !== 'ready'" @click="viewQuickLook">
        <span class="material-icons" aria-hidden="true">view_in_ar</span>
        {{ usdz.state === 'busy' ? 'Preparing…' : usdz.state === 'error' ? 'Not available' : 'View in your space' }}
      </button>
      <p v-else-if="!checking" class="ar-note">
        AR runs on a phone or tablet: open this page in Chrome on Android or Safari on iPhone / iPad.
        <template v-if="!secure"> The page must be served over https.</template>
      </p>
      <p class="ar-note">Full size, as shown on screen (hidden layers stay hidden). The house and props are not included.</p>
      <div class="ar-files">
        <span>Download</span>
        <button :disabled="!!busy" @click="download('glb')">{{ busy === 'glb' ? '…' : '.glb' }}</button>
        <button :disabled="!!busy" @click="download('usdz')">{{ busy === 'usdz' ? '…' : '.usdz' }}</button>
      </div>
    </template>
    <p v-if="error" class="ar-note warn" role="alert">{{ error }}</p>
  </div>

  <!-- WebXR DOM overlay: shown over the camera view during a session -->
  <Teleport to="body">
    <div ref="overlay" class="ar-overlay">
      <p v-if="xrMessage" class="ar-msg">{{ xrMessage }}</p>
      <div class="ar-ctrl" @beforexrselect.prevent>
        <template v-if="xrState === 'placed'">
          <button aria-label="Turn left" @click="xr?.rotate(15)"><span class="material-icons" aria-hidden="true">rotate_left</span></button>
          <button aria-label="Turn right" @click="xr?.rotate(-15)"><span class="material-icons" aria-hidden="true">rotate_right</span></button>
          <button @click="toggleTabletop">{{ tabletop ? 'Full size' : `Table-top 1:${TABLETOP}` }}</button>
          <button @click="xr?.move()">Move</button>
        </template>
        <button class="ar-exit" @click="xr?.end()">Exit AR</button>
      </div>
    </div>
  </Teleport>
</template>

<style scoped>
.ar-pop {
  position: absolute;
  top: 60px;
  left: 12px;
  z-index: 7;
  width: 240px;
  padding: 8px 8px 10px;
  border-radius: 6px;
  background: var(--canvas-btn);
  color: #fff;
  font: 13px/1.3 var(--font);
}
.ar-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 0 0 6px 4px;
  font-family: var(--font-title);
  font-size: 10px;
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.14em;
  color: rgba(255, 255, 255, 0.6);
}
.ar-x {
  display: grid;
  place-items: center;
  border: none;
  background: transparent;
  color: rgba(255, 255, 255, 0.75);
  padding: 2px;
  cursor: pointer;
}
.ar-x .material-icons {
  font-size: 16px;
}
.ar-main {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  width: 100%;
  padding: 9px 10px;
  border: none;
  border-radius: 5px;
  background: var(--brand);
  color: #fff;
  font: 600 13px/1 var(--font);
  cursor: pointer;
}
.ar-main:hover:not(:disabled) {
  background: var(--brand-hover);
}
.ar-main:disabled {
  opacity: 0.6;
  cursor: default;
}
.ar-note {
  margin: 8px 4px 0;
  font-size: 11px;
  color: rgba(255, 255, 255, 0.6);
}
.ar-note.warn {
  color: #ffd770;
}
.ar-files {
  display: flex;
  align-items: center;
  gap: 6px;
  margin: 10px 4px 0;
  font-size: 11px;
  color: rgba(255, 255, 255, 0.6);
}
.ar-files button {
  border: 1px solid rgba(255, 255, 255, 0.3);
  border-radius: 4px;
  background: transparent;
  color: #fff;
  font: 600 11px/1 var(--font);
  padding: 5px 8px;
  cursor: pointer;
}
.ar-files button:hover:not(:disabled) {
  background: rgba(255, 255, 255, 0.15);
}
.ar-files button:disabled {
  opacity: 0.5;
  cursor: default;
}

/* WebXR overlay (fullscreen over the camera while a session runs) */
.ar-overlay {
  display: none;
}
.ar-overlay.on {
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  align-items: center;
  position: fixed;
  inset: 0;
  z-index: 1000;
  padding: max(16px, env(safe-area-inset-top)) 12px max(20px, env(safe-area-inset-bottom));
  pointer-events: none;
  font: 14px/1.3 var(--font, system-ui, sans-serif);
}
.ar-msg {
  margin: 0;
  padding: 8px 14px;
  border-radius: 18px;
  background: rgba(0, 0, 0, 0.55);
  color: #fff;
}
.ar-ctrl {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 8px;
  margin-top: auto;
  pointer-events: auto;
}
.ar-ctrl button {
  display: flex;
  align-items: center;
  justify-content: center;
  min-width: 48px;
  min-height: 44px;
  padding: 0 14px;
  border: none;
  border-radius: 22px;
  background: rgba(0, 0, 0, 0.6);
  color: #fff;
  font: 600 14px/1 var(--font, system-ui, sans-serif);
}
.ar-ctrl .ar-exit {
  background: rgba(255, 255, 255, 0.9);
  color: #111;
}
@media (max-width: 640px) {
  .ar-pop {
    top: 52px;
    left: 8px;
  }
}
</style>

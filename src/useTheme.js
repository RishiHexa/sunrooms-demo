import { computed, ref } from 'vue'

// Light / dark appearance. A UI preference only: it never reaches the plan, layout, cut list,
// BOM, pricing or any export, and no calculation reads it.
//
// Light is the default: with nothing stored the app is light, whatever the OS setting says.
// Clicking the header toggle stores an explicit choice. The same rules run in index.html before
// first paint so a stored dark choice never flashes white; keep the two in step (storage key,
// attribute, theme-color).

export const THEME_KEY = 'sunroom.theme'
const META_COLOR = { light: '#2b4c6f', dark: '#1b2838' } // header colour, for the mobile browser chrome

function readStored() {
  try {
    const v = localStorage.getItem(THEME_KEY)
    return v === 'light' || v === 'dark' ? v : null
  } catch {
    return null // storage blocked (private mode, sandboxed frame): just don't persist
  }
}

const choice = ref(readStored()) // 'light' | 'dark' | null (= the default, light)

/** The theme in effect right now: 'light' | 'dark'. */
const theme = computed(() => choice.value ?? 'light')

function apply() {
  if (typeof document === 'undefined') return
  document.documentElement.dataset.theme = theme.value
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', META_COLOR[theme.value])
}

export function setTheme(next) {
  choice.value = next === 'light' || next === 'dark' ? next : null
  try {
    if (choice.value) localStorage.setItem(THEME_KEY, choice.value)
    else localStorage.removeItem(THEME_KEY)
  } catch {
    /* not persisted */
  }
  apply()
}

export function toggleTheme() {
  setTheme(theme.value === 'dark' ? 'light' : 'dark')
}

apply()

export function useTheme() {
  return { theme, isDark: computed(() => theme.value === 'dark'), toggleTheme, setTheme }
}

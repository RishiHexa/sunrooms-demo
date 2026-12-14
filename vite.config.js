import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import basicSsl from '@vitejs/plugin-basic-ssl'

// `npm run dev:phone` (mode 'phone'): HTTPS with a self-signed certificate on the local network, so
// a phone can open the dev server and use AR (WebXR needs a secure page). Plain `npm run dev` and the
// production build are unchanged.
export default defineConfig(({ mode }) => ({
  plugins: [vue(), ...(mode === 'phone' ? [basicSsl()] : [])],
  build: {
    rolldownOptions: {
      input: {
        main: 'index.html',
        slab: 'slab.html', // standalone slab cross-section reference page
      },
    },
  },
}))

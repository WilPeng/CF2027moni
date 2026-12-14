import { createApp } from 'vue'
import { createPinia } from 'pinia'
import router from './router'
import App from './App.vue'
import {
  Alert, Avatar, Button, Card, Checkbox, CheckboxGroup, Col, DatePicker, Dialog, Divider, Empty,
  Form, FormItem, Icon, Input, InputNumber, List, ListItem, Loading, Option, Pagination,
  Popconfirm, Radio, RadioButton, RadioGroup, Row, Select, Space, Switch, TabPanel, Table,
  Tabs, Tag, Textarea, Timeline, TimelineItem, Tooltip,
} from 'tdesign-vue-next'
import 'tdesign-vue-next/es/style/index.css'
import './assets/styles/global.scss'
import './assets/styles/workspace.scss'
import './assets/styles/round-work.scss'
import './assets/styles/memphis.scss'
import { SESSION_EXPIRED_EVENT } from './services/api'
import { useAuthStore } from './stores/authStore'
import { useSfRealtimeStore } from './stores/sfRealtimeStore'

const app = createApp(App)
const pinia = createPinia()

app.use(pinia)
const auth = useAuthStore(pinia)
const realtime = useSfRealtimeStore(pinia)
window.addEventListener(SESSION_EXPIRED_EVENT, () => {
  const route = router.currentRoute.value
  realtime.disconnect()
  auth.clearAuth()
  if (route.meta.requiresAdmin || route.meta.requiresPlayer) {
    void router.replace({
      name: 'Login',
      params: { gameId: auth.currentGameId },
      query: { redirect: route.fullPath },
    })
  }
})

app.use(router)
for (const component of [
  Alert, Avatar, Button, Card, Checkbox, CheckboxGroup, Col, DatePicker, Dialog, Divider, Empty,
  Form, FormItem, Icon, Input, InputNumber, List, ListItem, Loading, Option, Pagination,
  Popconfirm, Radio, RadioButton, RadioGroup, Row, Select, Space, Switch, TabPanel, Table,
  Tabs, Tag, Textarea, Timeline, TimelineItem, Tooltip,
]) {
  app.use(component)
}

app.mount('#app')

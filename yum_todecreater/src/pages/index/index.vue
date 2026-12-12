<script setup lang="ts">
import { computed, ref } from 'vue'
import { onLoad, onUnload } from '@dcloudio/uni-app'

interface Task {
  requestId?: string
  title: string
  location: string
  due: string
  status?: 'saved' | 'failed'
  error?: string
}
interface TodoList { id: string; displayName: string }
interface Device { id: string; code: string; url: string; interval: number; expiresIn: number }
interface PendingDevice extends Device { expiresAt: number }
interface Screenshot { path: string; size: number; file?: File }
interface OrbitTask { id: string; title: string; listName: string; dueAt: string | null; localDue: string; zone: string; notes: string }
const activePanel = ref<'source' | 'results' | 'account' | 'task' | ''>('')
const accountReturn = ref<'source' | 'results' | ''>('')
const orbitTasks = ref<OrbitTask[]>([])
const activeTask = ref<OrbitTask>()
const previewPath = ref('')
const replacing = ref(false)
const showOriginal = ref(false)
const loadingOrbit = ref(false)
const orbitError = ref('')
const panelTitle = computed(() => {
  if (previewPath.value) return '截图预览'
  if (activePanel.value === 'account') return '星云'
  if (activePanel.value === 'task') return '行星详情'
  return '凝聚行星'
})

const apiBase = (import.meta.env.VITE_API_BASE || '').replace(/\/$/, '')
const text = ref('')
const images = ref<Screenshot[]>([])
const imageNotice = ref('')
const draggingImages = ref(false)
// #ifdef H5
const desktopPointer = window.matchMedia('(any-pointer: fine)').matches
// #endif
const maxImages = 6
const megabyte = 1024 * 1024
const source = ref('')
const tasks = ref<Task[]>([])
const analyzed = ref(false)
const working = ref(false)
const saving = ref(false)
const connecting = ref(false)
const connected = ref(false)
const device = ref<PendingDevice>()
const lists = ref<TodoList[]>([])
const listIndex = ref(-1)
const notice = ref('')
const accountNotice = ref('')
const storageKey = `todo.microsoft.session:${apiBase}`
const pendingStorageKey = `${storageKey}:pending`
let session = ''
let pollTimer: ReturnType<typeof setTimeout> | undefined
let connectionAttempt = 0
let refreshOrbitAfterLoad = false
const savedCount = computed(() => tasks.value.filter(task => task.status === 'saved').length)
const canAnalyze = computed(() => Boolean(text.value.trim() || images.value.length))
const canSave = computed(() => Boolean(lists.value[listIndex.value] && source.value.trim() &&
  tasks.value.some(task => task.status !== 'saved') &&
  tasks.value.every(task => task.status === 'saved' || task.title.trim())))

function headers() {
  return session ? { Authorization: `Bearer ${session}` } : {}
}

class RequestError extends Error {
  constructor(message: string, readonly status: number) {
    super(message)
  }
}

function api<T>(path: string, method: 'GET' | 'POST' | 'DELETE' = 'GET', data?: Record<string, unknown>) {
  return new Promise<T>((resolve, reject) => {
    // #ifdef APP-PLUS
    if (!apiBase) return reject(new Error('请在打包配置中填写后端 HTTPS 地址'))
    // #endif
    uni.request({
      url: apiBase + '/api/' + path, method, data,
      header: { 'Content-Type': 'application/json', ...headers() }, timeout: 100000,
      success: response => {
        const result = response.data as T & { message?: string }
        if (response.statusCode >= 200 && response.statusCode < 300) resolve(result)
        else reject(new RequestError(result?.message || `服务请求失败（${response.statusCode}）`, response.statusCode))
      },
      fail: () => reject(new Error('无法连接后端，请检查网络和服务地址'))
    })
  })
}

function canAddImages(selected: { size: number }[]) {
  const batch = [...images.value, ...selected]
  if (batch.length > maxImages) {
    imageNotice.value = '每批最多上传 6 张截图'
    return false
  }
  if (batch.some(file => file.size > 8 * megabyte) || batch.reduce((sum, file) => sum + file.size, 0) > 24 * megabyte) {
    imageNotice.value = '单张截图上限 8 MB，一批截图合计上限 24 MB'
    return false
  }
  imageNotice.value = ''
  return true
}

function chooseImage() {
  uni.chooseImage({
    count: maxImages - images.value.length, sizeType: ['original'], sourceType: ['album'],
    success: result => {
      const paths = Array.isArray(result.tempFilePaths) ? result.tempFilePaths : [result.tempFilePaths]
      const files = Array.isArray(result.tempFiles) ? result.tempFiles : [result.tempFiles]
      const selected = paths.map((path, index) => ({ path, size: files[index]?.size ?? 0 }))
      if (canAddImages(selected)) images.value.push(...selected)
    },
    fail: error => { if (!error.errMsg.includes('cancel')) imageNotice.value = '无法打开图片选择器' }
  })
}

function removeImage(index: number) {
  const [removed] = images.value.splice(index, 1)
  // #ifdef H5
  if (removed.file) URL.revokeObjectURL(removed.path)
  // #endif
  imageNotice.value = ''
}

// #ifdef H5
function dragOver(event: DragEvent) {
  if (!event.dataTransfer?.types.includes('Files')) return
  event.preventDefault()
  draggingImages.value = !working.value && !saving.value
  event.dataTransfer.dropEffect = draggingImages.value ? 'copy' : 'none'
}

function dragLeave(event: DragEvent) {
  if (!event.relatedTarget) draggingImages.value = false
}

function dropImages(event: DragEvent) {
  const transfer = event.dataTransfer
  if (!transfer?.types.includes('Files')) return
  event.preventDefault()
  draggingImages.value = false
  if (working.value || saving.value) {
    imageNotice.value = '请等当前操作完成后再添加截图'
    return
  }
  const files = Array.from(transfer.files)
  if (!files.length || files.some(file => !file.size ||
    !(/^(image\/(png|jpeg|gif|webp))$/i.test(file.type) || (!file.type && /\.(png|jpe?g|gif|webp)$/i.test(file.name))))) {
    imageNotice.value = '请拖入 PNG、JPEG、GIF 或 WebP 图片文件'
    return
  }
  if (canAddImages(files)) {
    images.value.push(...files.map(file => ({ path: URL.createObjectURL(file), size: file.size, file })))
    activePanel.value = 'source'
  }
}
// #endif

function upload() {
  return new Promise<{ source: string; tasks: Task[] }>((resolve, reject) => {
    // #ifdef APP-PLUS
    if (!apiBase) return reject(new Error('请在打包配置中填写后端 HTTPS 地址'))
    // #endif
    uni.uploadFile({
      url: apiBase + '/api/analyze',
      files: images.value.map(({ path, file }, index) => ({ name: `image_${index}`, uri: path, ...(file ? { file } : {}) })),
      formData: { textJson: JSON.stringify(text.value) },
      header: headers(),
      timeout: 100000,
      success: response => {
        try {
          const result = JSON.parse(response.data)
          if (response.statusCode === 200) resolve(result)
          else reject(new RequestError(result.message || '截图识别失败', response.statusCode))
        } catch {
          reject(new Error('后端返回了无法读取的响应'))
        }
      },
      fail: () => reject(new Error('截图上传失败，请检查网络'))
    })
  })
}

async function analyze(confirmed = false) {
  if (!canAnalyze.value || working.value || saving.value) return
  if (!confirmed && tasks.value.some(task => task.status !== 'saved')) {
    replacing.value = true
    return
  }
  replacing.value = false
  working.value = true
  notice.value = ''
  try {
    const result = images.value.length
      ? await upload()
      : await api<{ source: string; tasks: Task[] }>('analyze', 'POST', { text: text.value })
    source.value = result.source
    tasks.value = result.tasks
    showOriginal.value = false
    analyzed.value = true
    activePanel.value = 'results'
  } catch (error) {
    notice.value = (error as Error).message
    if (error instanceof RequestError && error.status === 401) {
      handleAccountError(error)
      openAccount('source')
    }
  } finally {
    working.value = false
  }
}

async function loadLists() {
  lists.value = await api<TodoList[]>('lists')
  listIndex.value = lists.value.length ? 0 : -1
  if (!lists.value.length) accountNotice.value = '此账号还没有可用的待办列表'
}

async function restoreConnection() {
  if (!session || connecting.value || saving.value) return
  connecting.value = true
  accountNotice.value = ''
  try {
    await loadLists()
    connected.value = true
    void loadOrbit()
  } catch (error) {
    handleAccountError(error)
  } finally {
    connecting.value = false
  }
}

async function loadOrbit() {
  if (!session || !connected.value || loadingOrbit.value) return
  const current = session
  loadingOrbit.value = true
  orbitError.value = ''
  try {
    const result = await api<OrbitTask[]>('tasks')
    if (current === session) orbitTasks.value = result
  } catch (error) {
    if (current !== session) return
    if (error instanceof RequestError && error.status === 401) handleAccountError(error)
    orbitError.value = (error as Error).message
  } finally {
    if (current === session) {
      loadingOrbit.value = false
      if (refreshOrbitAfterLoad) {
        refreshOrbitAfterLoad = false
        void loadOrbit()
      }
    }
  }
}

function showTask(task: OrbitTask) {
  activeTask.value = task
  activePanel.value = 'task'
}

function formatDeadline(task: OrbitTask) {
  if (task.dueAt) return new Date(new Date(task.dueAt).getTime() + 8 * 3600000).toISOString().slice(0, 16).replace('T', ' ') + ' 北京时间'
  if (task.localDue) return task.localDue.slice(0, 16).replace('T', ' ') + (task.zone ? ' · ' + task.zone : '')
  return '未设截止时间'
}

function openAccount(back: 'source' | 'results' | '' = '') {
  clearPreview()
  accountReturn.value = back
  activePanel.value = 'account'
}

function openCreation() {
  if (working.value) activePanel.value = 'source'
  else activePanel.value = analyzed.value && tasks.value.some(task => task.status !== 'saved') ? 'results' : 'source'
}

function clearPreview() {
  previewPath.value = ''
}

function closePanel() {
  if (previewPath.value) {
    clearPreview()
    return
  }
  replacing.value = false
  activePanel.value = ''
}

function handleAccountError(error: unknown) {
  if (error instanceof RequestError && error.status === 401) clearConnection()
  accountNotice.value = (error as Error).message
}

function poll(attempt: number, delay: number, expires: number) {
  pollTimer = setTimeout(async () => {
    if (attempt !== connectionAttempt) return
    if (Date.now() >= expires) {
      // The server may have saved the grant before the browser was suspended.
      device.value = undefined
      uni.removeStorageSync(pendingStorageKey)
      await restoreConnection()
      return
    }
    let result
    try {
      result = await api<{ connected: boolean; interval: number }>('connect/poll', 'POST')
    } catch (error) {
      if (attempt !== connectionAttempt) return
      if (error instanceof RequestError && error.status < 500 && error.status !== 429) {
        handleAccountError(error)
        return
      }
      accountNotice.value = `${(error as Error).message}。正在重试授权检查。`
      return poll(attempt, Math.max(delay, 10000), expires)
    }
    if (attempt !== connectionAttempt) return
    accountNotice.value = ''
    if (!result.connected) return poll(attempt, result.interval || delay, expires)
    device.value = undefined
    uni.removeStorageSync(pendingStorageKey)
    await restoreConnection()
  }, delay)
}

function clearConnection() {
  clearTimeout(pollTimer)
  connectionAttempt++
  uni.removeStorageSync(storageKey)
  uni.removeStorageSync(pendingStorageKey)
  session = ''
  device.value = undefined
  connected.value = false
  orbitTasks.value = []
  activeTask.value = undefined
  loadingOrbit.value = false
  refreshOrbitAfterLoad = false
  orbitError.value = ''
  lists.value = []
  listIndex.value = -1
  accountNotice.value = ''
}

async function disconnect() {
  if (connecting.value || saving.value) return
  connecting.value = true
  try {
    if (session) await api('connect', 'DELETE')
    clearConnection()
  } catch (error) {
    handleAccountError(error)
  } finally {
    connecting.value = false
  }
}

async function connect() {
  if (connecting.value || saving.value) return
  connecting.value = true
  clearTimeout(pollTimer)
  connectionAttempt++
  try {
    if (session) await api('connect', 'DELETE')
    clearConnection()
    const result = await api<Device>('connect', 'POST')
    const pending = { ...result, expiresAt: Date.now() + result.expiresIn * 1000 }
    device.value = pending
    session = result.id
    uni.setStorageSync(pendingStorageKey, pending)
    uni.setStorageSync(storageKey, session)
    poll(connectionAttempt, result.interval, pending.expiresAt)
  } catch (error) {
    accountNotice.value = (error as Error).message
  } finally {
    connecting.value = false
  }
}

function openMicrosoft() {
  const current = device.value
  if (!current) return
  // #ifdef H5
  window.open(current.url, '_blank', 'noopener,noreferrer')
  // #endif
  // #ifdef APP-PLUS
  plus.runtime.openURL(current.url)
  // #endif
}

function previewImage(index: number) {
  previewPath.value = images.value[index].path
}

function copyCode() {
  if (device.value) uni.setClipboardData({ data: device.value.code, showToast: false, success: () => { accountNotice.value = '授权码已复制' } })
}

function setDate(task: Task, date: string) {
  const time = task.due.split('T')[1]
  task.due = time ? `${date}T${time}` : date
}

async function save() {
  if (!canSave.value || saving.value || working.value) return
  saving.value = true
  notice.value = ''
  const listId = lists.value[listIndex.value].id
  const original = source.value
  const before = savedCount.value
  try {
    for (const task of tasks.value) {
      if (task.status === 'saved') continue
      task.requestId ||= `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`
      try {
        await api<{ id: string }>('tasks', 'POST', { title: task.title, location: task.location, due: task.due, listId, source: original, requestId: task.requestId })
        task.status = 'saved'
        task.error = undefined
      } catch (error) {
        task.status = 'failed'
        task.error = (error as Error).message
        if (error instanceof RequestError && error.status === 401) handleAccountError(error)
        notice.value = '写入已暂停。请在微软 To Do 核对失败事项是否已创建，再重试。'
        return
      }
    }
    notice.value = `已写入 ${savedCount.value} 条事项`
  } finally {
    saving.value = false
    if (savedCount.value > before) {
      if (loadingOrbit.value) refreshOrbitAfterLoad = true
      else void loadOrbit()
    }
  }
}

onLoad(() => {
  // #ifdef H5
  window.addEventListener('dragover', dragOver)
  window.addEventListener('dragleave', dragLeave)
  window.addEventListener('drop', dropImages)
  // #endif
  const stored = uni.getStorageSync(storageKey)
  if (typeof stored === 'string' && stored) {
    session = stored
    const pending = uni.getStorageSync(pendingStorageKey) as PendingDevice | undefined
    if (pending?.id === stored && pending.expiresAt > Date.now()) {
      device.value = pending
      poll(connectionAttempt, 0, pending.expiresAt)
      return
    }
    uni.removeStorageSync(pendingStorageKey)
    void restoreConnection()
  }
})
onUnload(() => {
  // #ifdef H5
  window.removeEventListener('dragover', dragOver)
  window.removeEventListener('dragleave', dragLeave)
  window.removeEventListener('drop', dropImages)
  for (const image of images.value) if (image.file) URL.revokeObjectURL(image.path)
  // #endif
  clearTimeout(pollTimer)
  connectionAttempt++
})
</script>

<template>
  <view class="shell">
    <view class="planet-stage" :class="{ 'orbit-paused': activePanel }" aria-label="待办星图" :inert="activePanel ? true : undefined">
      <button class="nebula-entry scene-button" @click="openAccount()" aria-label="星云，管理微软账号">
        <view class="command-art nebula-art" aria-hidden="true" />
        <text>星云</text>
      </button>
      <view class="orbit-system">
        <view class="orbit orbit-outer" aria-hidden="true" />
        <view class="orbit orbit-inner" aria-hidden="true" />
        <view class="planet-core" :class="{ 'core-ready': draggingImages, 'core-working': working || saving }">
          <view class="core-rim" aria-hidden="true" />
          <view class="planet-art core-art" aria-hidden="true" />
        </view>
        <view v-for="(task, index) in orbitTasks" :key="task.id" :class="['constellation-item', 'star-' + index]">
          <button class="orbit-task scene-button" :aria-label="task.title" @click="showTask(task)">
            <view class="planet-art task-star" aria-hidden="true" />
            <text class="orbit-name">{{ task.title }}</text>
          </button>
          <!-- #ifdef H5 -->
          <view class="task-tooltip" role="tooltip">
            <text class="tooltip-title">{{ task.title }}</text>
            <text>{{ formatDeadline(task) }}</text>
            <text>{{ task.listName }}</text>
            <text v-if="task.notes" class="tooltip-notes">{{ task.notes }}</text>
          </view>
          <!-- #endif -->
        </view>
      </view>
      <view v-if="connected && !orbitTasks.length" class="orbit-status" role="status">
        <text>{{ loadingOrbit ? '正在同步行星' : orbitError || '星图暂无待办' }}</text>
        <button v-if="orbitError && !loadingOrbit" class="secondary" @click="loadOrbit">重新同步</button>
      </view>
      <button class="creation-entry scene-button" :class="{ 'creation-highlight': draggingImages }" @click="openCreation">
        <view class="command-art blackhole-art" aria-hidden="true" />
        <text>{{ draggingImages ? '松开添加截图' : '凝聚行星' }}</text>
      </button>
    </view>

    <view v-show="activePanel" class="sheet-backdrop" @click.self="closePanel">
      <view class="workspace" role="dialog" :aria-label="panelTitle" aria-modal="true" @keydown.esc="closePanel">
        <view class="message-header">
          <text class="message-title">{{ panelTitle }}</text>
          <button class="sheet-close secondary" @click="closePanel">{{ previewPath ? '返回' : '关闭' }}</button>
        </view>
        <image v-if="previewPath" class="message-preview" :src="previewPath" mode="aspectFit" />
        <view v-show="!previewPath">
        <view v-if="activePanel === 'source' || activePanel === 'results'" class="quest-track" aria-label="凝聚行星进度">
          <text :class="{ current: activePanel === 'source' && !working }">上传</text>
          <text :class="{ current: working }">分析</text>
          <text :class="{ current: activePanel === 'results' && !saving && savedCount < tasks.length }">核对</text>
          <text :class="{ current: saving || (tasks.length && savedCount === tasks.length) }">加入行星</text>
        </view>
        <view v-if="activePanel === 'task' && activeTask" class="panel task-detail">
          <text class="section-title">{{ activeTask.title }}</text>
          <text>{{ formatDeadline(activeTask) }}</text>
          <text>{{ activeTask.listName }}</text>
          <text v-if="activeTask.notes" class="detail-notes">{{ activeTask.notes }}</text>
        </view>
      <view class="column">
        <view v-show="activePanel === 'source'" class="panel source-panel">
          <text class="section-title" role="heading" aria-level="2">添加原文</text>
          <textarea v-model="text" class="field text-area" aria-label="通知原文" placeholder="在这里粘贴通知或聊天原文" :maxlength="20000" :disabled="working || saving" />
          <view class="image-box" :class="{ 'drag-active': draggingImages }">
            <view v-if="images.length" class="image-heading">
              <text>聊天截图</text>
              <text>{{ images.length }} / {{ maxImages }} 张</text>
            </view>
            <view v-if="images.length" class="image-grid">
              <view v-for="(image, index) in images" :key="index" class="image-item">
                <image :src="image.path" mode="aspectFit" class="preview" @click="previewImage(index)" />
                <button class="secondary" :aria-label="`移除截图 ${index + 1}`" :disabled="working || saving" @click="removeImage(index)">移除</button>
              </view>
            </view>
            <button class="secondary upload-button" :disabled="working || saving || images.length >= maxImages" @click="chooseImage">添加截图</button>
            <!-- #ifdef H5 -->
            <text v-if="desktopPointer" class="drag-hint">{{ draggingImages ? '松开鼠标添加截图' : '也可以把图片拖到网页' }}</text>
            <!-- #endif -->
            <text v-if="imageNotice" class="notice" role="status">{{ imageNotice }}</text>
          </view>
          <text v-if="notice" class="notice" role="status">{{ notice }}</text>
          <button class="primary" :disabled="!canAnalyze || working || saving" :loading="working" @click="analyze()">
            {{ working ? '正在分析' : '开始分析' }}
          </button>
        </view>

        <view v-if="activePanel === 'source' && replacing" class="panel replace-message" role="status">
          <text>重新分析会替换尚未加入的事项。</text>
          <view class="actions">
            <button class="secondary" @click="replacing = false">取消</button>
            <button class="primary" @click="analyze(true)">重新分析</button>
          </view>
        </view>
        <view v-show="activePanel === 'account'" class="panel account">
          <text class="section-title" role="heading" aria-level="2">{{ connected ? '微软 To Do 已连接' : '连接微软 To Do' }}</text>
          <button v-if="!connected && !device && !session" class="secondary" :disabled="connecting || saving" @click="connect">连接微软账号</button>
          <button v-if="session && !device && !lists.length" class="secondary" :disabled="connecting || saving" @click="restoreConnection">{{ connecting ? '正在恢复连接' : '重新加载列表' }}</button>
          <view v-if="device" class="fields">
            <text>复制授权码，在微软登录页输入。完成后返回当前页面。</text>
            <button class="code secondary" @click="copyCode">{{ device.code }}</button>
            <button class="primary" @click="openMicrosoft">打开微软登录页</button>
            <button class="secondary" :disabled="connecting" @click="connect">获取新授权码</button>
          </view>
          <button v-if="connected" class="secondary" :disabled="loadingOrbit" @click="loadOrbit">{{ loadingOrbit ? '正在同步' : '同步任务' }}</button>
          <button v-if="accountReturn" class="secondary" @click="activePanel = accountReturn">返回凝聚行星</button>
          <text v-if="orbitError" class="notice" role="status">{{ orbitError }}</text>
          <button v-if="session && !device" class="secondary" :disabled="saving || connecting" @click="disconnect">退出微软账号</button>
          <text v-if="accountNotice" class="notice" role="status">{{ accountNotice }}</text>
        </view>
      </view>

      <view class="column">
        <view v-show="activePanel === 'results'" class="panel results">
          <view class="results-heading">
            <text class="section-title" role="heading" aria-level="2">核对待办</text>
            <text v-if="tasks.length" class="result-count">{{ tasks.length }} 条</text>
          </view>
          <view v-if="!tasks.length" class="empty">
            <view class="empty-list" aria-hidden="true">
              <view v-for="line in 3" :key="line" class="empty-row"><view /><view /></view>
            </view>
            <text>{{ analyzed ? '这份原文里没有找到明确的待办事项。' : '提取后在这里核对事项' }}</text>
          </view>
          <view v-for="(task, index) in tasks" :key="index" class="task fields">
            <text v-if="task.status === 'saved'" class="saved">已写入</text>
            <label class="control">事项名称
              <input v-model="task.title" class="field" :maxlength="255" :disabled="saving || task.status === 'saved'" />
            </label>
            <label class="control">地点
              <input v-model="task.location" class="field" placeholder="可选" :maxlength="1000" :disabled="saving || task.status === 'saved'" />
            </label>
            <view class="control">
              <text>截止时间 · 北京时间</text>
              <view class="deadline">
                <picker mode="date" :value="task.due.slice(0, 10)" :disabled="saving || task.status === 'saved'"
                  @change="setDate(task, String($event.detail.value))">
                  <view class="field picker">{{ task.due.slice(0, 10) || '选择日期' }}</view>
                </picker>
                <picker mode="time" :value="task.due.slice(11)" :disabled="!task.due || saving || task.status === 'saved'"
                  @change="task.due = task.due.slice(0, 10) + 'T' + $event.detail.value">
                  <view class="field picker">{{ task.due.slice(11) || '选择时间' }}</view>
                </picker>
              </view>
              <view v-if="task.status !== 'saved'" class="actions">
                <button v-if="task.due" class="secondary" :disabled="saving" @click="task.due = ''">清空截止时间</button>
                <button class="secondary" :disabled="saving || working" @click="tasks.splice(index, 1)">移除事项</button>
              </view>
            </view>
            <text v-if="task.error" class="notice">{{ task.error }}</text>
          </view>
          <button v-if="analyzed" class="secondary" :aria-expanded="showOriginal" @click="showOriginal = !showOriginal">
            {{ showOriginal ? '收起备注原文' : '查看备注原文' }}
          </button>
          <label v-if="analyzed && showOriginal" class="control original">
            任务备注原文
            <textarea v-model="source" aria-label="任务备注原文" class="field text-area" :maxlength="40000"
              :disabled="saving || (!!tasks.length && savedCount === tasks.length)" />
          </label>
          <picker v-if="lists.length && tasks.length && savedCount < tasks.length" :range="lists" range-key="displayName" :value="listIndex" :disabled="saving"
            @change="listIndex = Number($event.detail.value)">
            <view class="field picker">加入列表 · {{ lists[listIndex]?.displayName }}</view>
          </picker>
          <button v-if="tasks.length && savedCount < tasks.length" class="primary" :disabled="!canSave || saving || working" :loading="saving" @click="save">
            {{ saving ? '正在加入' : '加入行星' }}
          </button>
          <button v-if="tasks.length && savedCount < tasks.length && !lists.length" class="secondary" @click="openAccount('results')">前往星云连接账号</button>
          <button class="secondary" :disabled="saving" @click="activePanel = 'source'">返回上传</button>
          <text v-if="notice && tasks.length" class="notice" role="status">{{ notice }}</text>
        </view>
      </view>
      </view>
      </view>
    </view>
  </view>
</template>

<style scoped>
.shell {
  --ink: #f1efff;
  --muted: #bcb9d5;
  --accent: #bfb1ff;
  --mint: #26213e;
  --paper: #151426;
  --line: #3e3958;
  color: var(--ink);
  font-size: 17px;
}
.results-heading, .image-heading { display: flex; align-items: center; }
.planet-stage {
  position: relative;
  isolation: isolate;
  width: 100%;
  min-height: 320px;
  height: 100vh;
  height: 100dvh;
  overflow: hidden;
  background: #080a18 url('../../assets/cartoon-starry-sky.webp') center / cover no-repeat;
}
.orbit-system {
  position: absolute;
  top: 44%;
  left: 50%;
  width: min(calc(100% - 164px), 940px);
  height: min(calc(100% - 210px), 500px);
  transform: translate(-50%, -50%);
}
.orbit, .planet-core, .constellation-item { position: absolute; top: 50%; left: 50%; transform: translate(-50%, -50%); }
.orbit { pointer-events: none; border: 1px solid #b4ace330; border-radius: 50%; }
.orbit-outer { width: 100%; height: 100%; }
.orbit-inner { width: 75%; height: 73%; border-style: dashed; opacity: .55; }
.planet-core {
  display: grid;
  place-items: center;
  width: clamp(120px, min(30vw, 34vh), 290px);
  aspect-ratio: 1;
  border-radius: 50%;
  box-shadow: 0 0 65px #4173da4a;
  transition: box-shadow 180ms ease, scale 180ms ease;
}
.planet-art {
  pointer-events: none;
  border-radius: 50%;
  background-image: url('../../assets/cartoon-planets.webp');
  background-size: 390% 260%;
  background-repeat: no-repeat;
}
.core-art { position: absolute; inset: 0; background-position: 93% 11%; }
.core-rim { position: absolute; inset: -13px; border: 1px solid #a4cafd65; border-right-color: transparent; border-left-color: transparent; border-radius: 50%; animation: orbit-spin 18s linear infinite; pointer-events: none; }
.core-ready { scale: 1.05; box-shadow: 0 0 82px #87bfff96; }
.core-working .core-rim { animation-duration: 2s; }
.scene-button { display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 5px; color: #f8f5ff; background: transparent; padding: 4px; text-shadow: 0 2px 8px #03020b, 0 1px 4px #03020b; }
.nebula-entry, .creation-entry { position: absolute; z-index: 4; }
.nebula-entry { top: max(15px, calc(var(--status-bar-height, 0px) + 7px), env(safe-area-inset-top)); right: max(20px, env(safe-area-inset-right)); }
.creation-entry { bottom: max(18px, calc(env(safe-area-inset-bottom) + 9px)); left: 50%; transform: translateX(-50%); min-width: 140px; font-weight: 740; white-space: nowrap; }
.creation-entry:active:not([disabled]) { transform: translateX(-50%) scale(.98); }
.command-art { aspect-ratio: 1; background-image: url('../../assets/space-commands.webp'); background-repeat: no-repeat; }
.nebula-art { width: clamp(62px, 7vw, 103px); background-size: 200% 100%; background-position: left center; }
.blackhole-art { width: clamp(76px, 10vw, 123px); background-size: 200% 100%; background-position: right center; transition: filter 180ms, scale 180ms; }
.creation-highlight .blackhole-art { filter: drop-shadow(0 0 23px #e497ff); scale: 1.09; }
.orbit-status { position: absolute; top: 72%; width: 100%; text-align: center; display: flex; flex-direction: column; align-items: center; gap: 10px; color: #c9d3ff; text-shadow: 0 2px 6px #07091d; }
.constellation-item { z-index: 2; width: min(166px, 37vw); animation: task-orbit 48s linear infinite; }
.orbit-paused .constellation-item { animation-play-state: paused; }
.star-0 { top: 0%; left: 50%; }
.star-1 { top: 24%; left: 90%; animation-delay: -9.6s; }
.star-2 { top: 83%; left: 86%; animation-delay: -19.2s; }
.star-3 { top: 83%; left: 14%; animation-delay: -28.8s; }
.star-4 { top: 24%; left: 10%; animation-delay: -38.4s; }
.orbit-task { width: 100%; min-height: 62px; }
.task-star {
  display: block;
  width: clamp(42px, 5.4vw, 73px);
  aspect-ratio: 1;
  box-shadow: 0 0 16px #889aff40;
  animation: star-glow 3.8s ease-in-out infinite alternate;
}
.star-0 .task-star { background-position: 6.7% 11%; }
.star-1 .task-star { background-position: 49.6% 11%; animation-delay: -.9s; }
.star-2 .task-star { background-position: 6.7% 88.6%; animation-delay: -1.6s; }
.star-3 .task-star { background-position: 49.6% 88.6%; animation-delay: -2.3s; }
.star-4 .task-star { background-position: 93% 88.6%; animation-delay: -3s; }
.orbit-name { max-width: 100%; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
.task-tooltip {
  display: none;
  pointer-events: none;
  flex-direction: column;
  gap: 5px;
  position: absolute;
  top: 100%;
  left: 50%;
  transform: translateX(-50%);
  width: min(285px, 50vw);
  padding: 12px;
  border: 1px solid #9081b9;
  border-radius: 10px;
  background: #191529f5;
  color: #ddd3ff;
  box-shadow: 0 10px 24px #070410b3;
}
.tooltip-title { color: #fff2ce; font-weight: 730; overflow-wrap: anywhere; }
.tooltip-notes { max-height: 5em; overflow: hidden; white-space: pre-wrap; overflow-wrap: anywhere; }
@media (hover: hover) and (pointer: fine) {
  .orbit-system { width: min(calc(100% - 320px), 940px); }
  .orbit-system:has(.orbit-task:hover, .orbit-task:focus-visible) .constellation-item { animation-play-state: paused; }
  .constellation-item:is(:hover, :has(.orbit-task:focus-visible)) { z-index: 5; }
  .constellation-item:is(:hover, :has(.orbit-task:focus-visible)) .task-tooltip { display: flex; }
  .scene-button:hover .command-art, .orbit-task:hover .task-star { filter: brightness(1.22); }
}
.sheet-backdrop { position: fixed; z-index: 20; inset: 0; box-sizing: border-box; overflow-y: auto; background: #050410b8; padding: max(24px, calc(var(--status-bar-height, 0px) + 12px)) 16px calc(24px + env(safe-area-inset-bottom)); }
.workspace { max-width: 700px; width: 100%; box-sizing: border-box; margin: 3vh auto 0; padding: 16px; background: var(--paper); border: 2px solid #aa9065; box-shadow: 0 0 0 4px #392e49, 0 20px 70px #080513e8; border-radius: 17px; animation: enter 220ms ease-out both; }
.sheet-close { margin: 0 0 12px auto; }
.workspace .panel { padding: 18px; }
.column, .panel, .fields, .control { display: flex; flex-direction: column; min-width: 0; gap: 16px; }
.panel { padding: 24px; border: 1px solid var(--line); border-radius: 20px; background: var(--paper); }
.section-title { font-weight: 730; font-size: 25px; line-height: 1.3; }
.account { background: #19172a; }
.results { background: #19172a; }
.results-heading, .image-heading { justify-content: space-between; gap: 12px; }
.result-count, .image-heading, .drag-hint { color: var(--muted); }
.deadline, .actions { display: flex; flex-wrap: wrap; gap: 8px; }
button { box-sizing: border-box; margin: 0; min-height: 48px; padding: 10px 15px; border: 1px solid transparent; border-radius: 11px; font: inherit; font-weight: 660; line-height: 1.5; white-space: normal; transition: background-color 150ms, transform 150ms; }
button:active:not([disabled]) { transform: scale(0.988); }
button:focus-visible, .field:focus-within { outline: 2px solid var(--accent); outline-offset: 2px; }
.primary, .primary[loading] { background: #efd098; color: #261a31; }
.primary[disabled] { background: #2b2740; color: #b2acc8; }
.secondary { background: #252137; border-color: var(--line); color: #ece5ff; }
.secondary[disabled] { background: #211e30; color: #a09ab8; }
.code { font-size: 23px; letter-spacing: 0.1em; }
.field { box-sizing: border-box; width: 100%; min-height: 48px; padding: 11px 13px; border: 1px solid var(--line); border-radius: 11px; background: #100f1c; color: var(--ink); font-size: 17px; line-height: 1.55; overflow-wrap: anywhere; }
.text-area { height: 162px; }
.image-box { display: flex; flex-direction: column; align-items: stretch; gap: 12px; padding: 16px; border: 1px dashed #746a9a; border-radius: 13px; background: #1c192f; transition: background-color 150ms, border-color 150ms; }
.image-box.drag-active { border-color: var(--accent); background: #32264d; }
.upload-button { align-self: center; padding-inline: 22px; }
.drag-hint { text-align: center; line-height: 1.5; }
.image-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; }
.image-item { display: flex; flex-direction: column; min-width: 0; gap: 6px; }
.preview { width: 100%; height: 112px; border-radius: 8px; background: #211d34; }
.empty { display: flex; min-height: 318px; flex-direction: column; align-items: center; justify-content: center; gap: 26px; text-align: center; }
.empty-list { display: flex; flex-direction: column; gap: 15px; width: min(168px, 82%); padding: 22px 18px; box-sizing: border-box; background: var(--paper); border: 1px solid var(--line); border-radius: 16px; box-shadow: 5px 5px 0 var(--mint); }
.empty-row { display: flex; align-items: center; gap: 12px; }
.empty-row > view:first-child { width: 13px; height: 13px; flex-shrink: 0; border: 1px solid #847aa8; border-radius: 4px; }
.empty-row > view:last-child { width: 90%; height: 5px; border-radius: 10px; background: #554d75; }
.empty-row:last-child > view:last-child { width: 57%; }
.task { padding: 16px; border: 1px solid var(--line); border-radius: 14px; background: var(--paper); }
.control { gap: 8px; font-weight: 620; }
.control .field { font-weight: 400; }
.deadline picker { flex: 1; min-width: 110px; }
.empty, .notice, .saved { color: var(--muted); line-height: 1.6; overflow-wrap: anywhere; }
.saved { color: var(--accent); font-weight: 650; }
.message-header { display: flex; align-items: center; justify-content: space-between; gap: 12px; border-bottom: 1px solid #826c4d; padding: 3px 4px 13px; margin-bottom: 14px; }
.message-title { font-weight: 780; font-size: clamp(22px, 4.5vw, 30px); color: #f5d693; }
.message-header .sheet-close { margin: 0; }
.message-preview { display: block; width: 100%; height: min(72vh, 720px); background: #0d0b1c; border-radius: 12px; }
.quest-track { display: flex; flex-wrap: wrap; gap: 5px; margin-bottom: 14px; border: 1px solid #4f4363; padding: 5px; border-radius: 11px; background: #151122; }
.quest-track text { flex: 1 1 auto; padding: 7px; text-align: center; white-space: nowrap; color: #d4cbed; }
.quest-track .current { color: #20172b; background: #f1cd8c; border-radius: 7px; font-weight: 740; }
.task-detail { line-height: 1.65; overflow-wrap: anywhere; }
.detail-notes { white-space: pre-wrap; line-height: 1.65; }
.replace-message { margin-top: 12px; border-color: #8e7245; color: #f5d693; }
@keyframes enter { from { opacity: 0; transform: translateY(7px); } to { opacity: 1; transform: translateY(0); } }
@keyframes orbit-spin { to { transform: rotate(360deg); } }
@keyframes star-glow { to { box-shadow: 0 0 22px #a5bbff72; scale: 1.045; } }
@keyframes task-orbit {
  0% { left: 50.00%; top: 0.00%; }
  5% { left: 65.45%; top: 2.45%; }
  10% { left: 79.39%; top: 9.55%; }
  15% { left: 90.45%; top: 20.61%; }
  20% { left: 97.55%; top: 34.55%; }
  25% { left: 100.00%; top: 50.00%; }
  30% { left: 97.55%; top: 65.45%; }
  35% { left: 90.45%; top: 79.39%; }
  40% { left: 79.39%; top: 90.45%; }
  45% { left: 65.45%; top: 97.55%; }
  50% { left: 50.00%; top: 100.00%; }
  55% { left: 34.55%; top: 97.55%; }
  60% { left: 20.61%; top: 90.45%; }
  65% { left: 9.55%; top: 79.39%; }
  70% { left: 2.45%; top: 65.45%; }
  75% { left: 0.00%; top: 50.00%; }
  80% { left: 2.45%; top: 34.55%; }
  85% { left: 9.55%; top: 20.61%; }
  90% { left: 20.61%; top: 9.55%; }
  95% { left: 34.55%; top: 2.45%; }
  100% { left: 50.00%; top: 0.00%; }
}
@media (hover: hover) and (pointer: fine) {
  .primary:hover:not([disabled]) { background: #ffe5aa; }
  .secondary:hover:not([disabled]) { background: var(--mint); }
}
@media (max-width: 850px) {
  .orbit-system { width: calc(100% - 126px); height: min(calc(100% - 215px), 560px); }
}
@media (min-width: 601px) and (max-width: 850px) and (hover: hover) and (pointer: fine) {
  .orbit-system { width: calc(100% - 320px); }
}
@media (max-width: 600px) {
  .planet-stage { background-size: 100% 100%; }
  .orbit-system { width: calc(100% - 104px); height: min(calc(100% - 206px), 420px); }
  .planet-core { width: clamp(112px, 37vw, 182px); }
  .workspace { margin-top: 0; padding: 10px; border-radius: 15px; }
  .workspace .panel { padding: 14px; }
  .empty { min-height: 160px; gap: 18px; }
  .nebula-entry { right: max(10px, env(safe-area-inset-right)); }
  .orbit-status { top: 68%; }
}
@media (orientation: landscape) and (max-height: 550px) {
  .orbit-system { height: calc(100% - 112px); }
  .planet-core { width: clamp(92px, 30vh, 155px); }
  .creation-entry { bottom: max(6px, env(safe-area-inset-bottom)); }
  .blackhole-art { width: 62px; }
  .orbit-status { top: 64%; }
  .task-tooltip { top: auto; bottom: 100%; }
}
@media (prefers-reduced-motion: reduce) {
  .workspace, .core-rim, .task-star, .constellation-item { animation: none; }
  button, .image-box, .planet-core { transition: none; }
}
</style>

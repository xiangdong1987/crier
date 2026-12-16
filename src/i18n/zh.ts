import type { en } from './en'

export const zh: Record<keyof typeof en, string> = {
  filled: 'Crier 已填好，检查后请自己点发送',
  missingTitle: '缺标题，请手填',
  copied: '已复制正文，请粘贴',
  copyFailed: '复制失败，请从侧边栏复制正文',
  reported: '已回填链接',
}

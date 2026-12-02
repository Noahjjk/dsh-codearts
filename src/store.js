/**
 * 插件自有目录解析。
 *
 * 与 harness 的 home-paths helper 同口径：`$DSH_HOME` 优先，否则 `~/.dsh`。
 * 独立成一个小模块（而不是从原 `store.js` 里带一整套设置/统计/可见性逻辑）——
 * 插件裁到只剩 CodeArts 后，宿主半身只需要这两个值。
 */

import path from 'node:path'
import os from 'node:os'

/** Same resolution the harness home-paths helper uses: `$DSH_HOME` else `~/.dsh`. */
export function resolveDshHome() {
  const fromEnv = process.env.DSH_HOME
  if (typeof fromEnv === 'string' && fromEnv.trim() !== '') return fromEnv.trim()
  return path.join(os.homedir(), '.dsh')
}

/** 插件数据目录名（在 DSH home 下）。 */
export const DATA_DIR_NAME = 'our-free-model'

package com.yino.mobile

import android.content.Context
import androidx.work.Worker
import androidx.work.WorkerParameters

class YinoPushWorker(
  appContext: Context,
  workerParams: WorkerParameters
) : Worker(appContext, workerParams) {
  override fun doWork(): Result {
    if (!YinoPushNativeBridge.ensureInitialized(applicationContext)) {
      return Result.retry()
    }
    if (!YinoPushNativeBridge.shouldRunBackgroundPush()) {
      YinoPushController.stopAll(applicationContext)
      return Result.success()
    }
    val sync = when (YinoPushNativeBridge.syncInboxOnce()) {
      0, 1, 2, 3 -> Result.success()
      else -> Result.retry()
    }
    // 补偿拉取之后再顺带看新版本：内部有 6 小时节流且失败一律吞掉，不拖累主链路。
    YinoUpdateCheck.notifyIfAvailable(applicationContext)
    return sync
  }
}

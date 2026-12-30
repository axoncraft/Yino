package com.yino.mobile

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

class YinoBootReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent?) {
    val action = intent?.action ?: return
    if (action != Intent.ACTION_BOOT_COMPLETED && action != Intent.ACTION_MY_PACKAGE_REPLACED) {
      return
    }
    val appCtx = context.applicationContext ?: context
    val pending = goAsync()
    Thread(
      {
        try {
          if (YinoPushNativeBridge.ensureInitialized(appCtx) &&
            YinoPushNativeBridge.shouldRunBackgroundPush()
          ) {
            // Android 15 禁止从 BOOT_COMPLETED 直接拉起受限前台服务，仅安全调度 WorkManager 补偿。
            YinoPushController.schedulePeriodicFallback(appCtx)
            YinoPushController.enqueueImmediateInboxSync(appCtx)
          }
        } finally {
          pending.finish()
        }
      },
      "yino-boot-init"
    ).start()
  }
}

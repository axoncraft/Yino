package com.yino.mobile

import android.app.Application
import androidx.lifecycle.DefaultLifecycleObserver
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleOwner
import androidx.lifecycle.ProcessLifecycleOwner

class YinoApplication : Application() {
  override fun onCreate() {
    super.onCreate()
    YinoPushNativeBridge.ensureInitialized(this)
    val lifecycle = ProcessLifecycleOwner.get().lifecycle
    val started = lifecycle.currentState.isAtLeast(Lifecycle.State.STARTED)
    YinoPushNativeBridge.setForeground(started)
    lifecycle.addObserver(object : DefaultLifecycleObserver {
      override fun onStart(owner: LifecycleOwner) {
        YinoPushNativeBridge.setForeground(true)
        YinoPushController.onAppForegrounded(this@YinoApplication)
      }

      override fun onStop(owner: LifecycleOwner) {
        YinoPushNativeBridge.setForeground(false)
      }
    })
  }
}

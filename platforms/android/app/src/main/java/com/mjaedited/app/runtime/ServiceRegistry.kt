package com.mjaedited.app.runtime

import com.mjaedited.app.auth.Authenticator
import com.mjaedited.app.browser.Plugin
import com.mjaedited.app.buildinfo.BuildInfo
import com.mjaedited.app.crashhandler.CrashHandler
import com.mjaedited.app.cursor.CursorController
import com.mjaedited.app.customtabs.CustomTabsPlugin
import com.mjaedited.app.device.Device
import com.mjaedited.app.file.FileUtils
import com.mjaedited.app.ftp.Ftp
import com.mjaedited.app.http.NativeHttpPlugin
import com.mjaedited.app.sdcard.SDcard
import com.mjaedited.app.security.Tee
import com.mjaedited.app.server.Server
import com.mjaedited.app.sftp.Sftp
import com.mjaedited.app.system.System as SystemService
import com.mjaedited.app.terminal.BackgroundExecutor
import com.mjaedited.app.terminal.Executor
import com.mjaedited.app.websocket.WebSocketPlugin
import com.mjaedited.app.webview.WebViewPlugin
import com.verso.clipboard.Clipboard

object ServiceRegistry {
    private val mainServices: List<ServiceDefinition> = listOf(
        ServiceDefinition(ServiceName.AUTHENTICATOR, loadOnStart = true) { Authenticator() },
        ServiceDefinition(ServiceName.BROWSER) { Plugin() },
        ServiceDefinition(ServiceName.CLIPBOARD) { Clipboard() },
        ServiceDefinition(ServiceName.NATIVE_HTTP) { NativeHttpPlugin() },
        ServiceDefinition(ServiceName.BUILD_INFO) { BuildInfo() },
        ServiceDefinition(ServiceName.CRASH_HANDLER, loadOnStart = true) { CrashHandler() },
        ServiceDefinition(ServiceName.CURSOR_CONTROLLER) { CursorController() },
        ServiceDefinition(ServiceName.CUSTOM_TABS) { CustomTabsPlugin() },
        ServiceDefinition(ServiceName.DEVICE) { Device() },
        ServiceDefinition(ServiceName.FILE, loadOnStart = true) { FileUtils() },
        ServiceDefinition(ServiceName.FTP) { Ftp() },
        ServiceDefinition(ServiceName.TEE) { Tee() },
        ServiceDefinition(ServiceName.SD_CARD) { SDcard() },
        ServiceDefinition(ServiceName.SERVER) { Server() },
        ServiceDefinition(ServiceName.SFTP) { Sftp() },
        ServiceDefinition(ServiceName.SYSTEM) { SystemService() },
        ServiceDefinition(ServiceName.EXECUTOR) { Executor() },
        ServiceDefinition(ServiceName.BACKGROUND_EXECUTOR) { BackgroundExecutor() },
        ServiceDefinition(ServiceName.WEB_SOCKET) { WebSocketPlugin() },
        ServiceDefinition(ServiceName.MJAEDITED_WEB_VIEW) { WebViewPlugin() },
        ServiceDefinition(ServiceName.APP) { App() },
        ServiceDefinition(ServiceName.SYSTEM_BAR, loadOnStart = true) { SystemBarPlugin() },
    )

    val definitions: List<ServiceDefinition> =
        mainServices + EditionServices.services + ChannelServices.services
}

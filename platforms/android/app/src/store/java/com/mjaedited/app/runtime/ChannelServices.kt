package com.mjaedited.app.runtime

import com.mjaedited.iap.Iap

internal object ChannelServices : ServiceModule {
    override val services: List<ServiceDefinition> = listOf(
        ServiceDefinition(ServiceName.IAP) { Iap() },
    )
}

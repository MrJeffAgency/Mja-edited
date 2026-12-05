package com.mjaedited.app.runtime

import app.mjaedited.ads.AdMob

internal object EditionServices : ServiceModule {
    override val services: List<ServiceDefinition> = listOf(
        ServiceDefinition(ServiceName.AD_MOB) { AdMob() },
    )
}

package dev.oldtown.android.ui

enum class SettingsSection { PHOTO, CONNECTION, THIS_DEVICE, DIRECTORY, PHONE, SERVICES, APPEARANCE, HISTORY, ADMINISTRATION, VERSION }

fun settingsSections(admin: Boolean, services: Boolean): List<SettingsSection> = buildList {
    add(SettingsSection.PHOTO)
    if (admin) {
        add(SettingsSection.CONNECTION)
        add(SettingsSection.THIS_DEVICE)
        add(SettingsSection.DIRECTORY)
    }
    add(SettingsSection.PHONE)
    if (services) add(SettingsSection.SERVICES)
    add(SettingsSection.APPEARANCE)
    add(SettingsSection.HISTORY)
    if (admin) {
        add(SettingsSection.ADMINISTRATION)
        add(SettingsSection.VERSION)
    }
}

fun historyCount(n: Int): String = when (n) {
    0 -> "Aucun message sur ce téléphone"
    1 -> "1 message sur ce téléphone"
    else -> "$n messages sur ce téléphone"
}

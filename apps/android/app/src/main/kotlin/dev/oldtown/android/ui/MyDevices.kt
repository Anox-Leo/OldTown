package dev.oldtown.android.ui

import dev.oldtown.core.PersonDevice
import java.text.Collator
import java.util.Locale

data class MyDeviceRow(
    val device: PersonDevice,
    val kind: DeviceKind,
    val self: Boolean,
    val status: String,
)

private val names: Collator = Collator.getInstance(Locale.FRENCH)

fun selfLabel(kind: DeviceKind): String = if (kind == DeviceKind.TABLET) "cette tablette" else "ce téléphone"

fun myDevices(devices: List<PersonDevice>, self: String?): List<MyDeviceRow> = devices
    .filter { deviceKind(it.kind) != DeviceKind.CLI }
    .map { d ->
        val kind = deviceKind(d.kind)
        val mine = d.deviceId == self
        val where = when {
            mine -> selfLabel(kind)
            d.online -> "en ligne"
            else -> "hors ligne"
        }
        val state = if (d.upToDate || mine) where else "pas à jour"
        val status = if (d.default) "Principal · $state" else state
        MyDeviceRow(d, kind, mine, status.replaceFirstChar { it.titlecase(Locale.FRENCH) })
    }
    .sortedWith(
        compareByDescending<MyDeviceRow> { it.device.default }
            .thenByDescending { it.self }
            .thenBy(names) { it.device.name },
    )

fun commandLineDevices(devices: List<PersonDevice>): List<PersonDevice> =
    devices.filter { deviceKind(it.kind) == DeviceKind.CLI }.sortedWith(compareBy(names) { it.name })

fun pronoun(kind: DeviceKind): String = if (kind == DeviceKind.TABLET) "Elle" else "Il"

private const val MAX_NAME = 64

fun validDeviceName(name: String, current: String): Boolean {
    val n = name.trim()
    return n.isNotEmpty() && n.codePointCount(0, n.length) <= MAX_NAME && n != current && n.none { it.isISOControl() }
}

fun nameTaken(name: String, devices: List<PersonDevice>, device: String): Boolean =
    devices.any { it.deviceId != device && it.name == name.trim() }

enum class Category(val kind: DeviceKind, val wire: String, val label: String) {
    PHONE(DeviceKind.PHONE, "phone", "Téléphone"),
    TABLET(DeviceKind.TABLET, "tablet", "Tablette"),
    LAPTOP(DeviceKind.LAPTOP, "laptop", "Ordinateur portable"),
    DESKTOP(DeviceKind.DESKTOP, "desktop", "Ordinateur fixe"),
}

fun categoryOf(device: PersonDevice): Category? = Category.entries.firstOrNull { it.wire == device.kind }

data class DeviceEdit(val name: String? = null, val category: Category? = null)

fun deviceEdit(device: PersonDevice, name: String, category: Category?): DeviceEdit? {
    val newName = name.trim().takeIf { it != device.name }
    if (newName != null && !validDeviceName(name, device.name)) return null
    val newCategory = category?.takeIf { it != categoryOf(device) }
    return DeviceEdit(newName, newCategory).takeIf { newName != null || newCategory != null }
}

suspend fun saveEdit(
    edit: DeviceEdit,
    rename: suspend (String) -> Unit,
    categorize: suspend (Category) -> Unit,
    onLeft: (DeviceEdit) -> Unit,
) {
    edit.name?.let {
        rename(it)
        onLeft(edit.copy(name = null))
    }
    edit.category?.let {
        categorize(it)
        onLeft(DeviceEdit())
    }
}

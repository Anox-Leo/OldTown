package dev.oldtown.android.ui

import android.graphics.Bitmap
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import dev.oldtown.android.files.ProfilePhoto
import dev.oldtown.android.relay.HubState
import dev.oldtown.android.relay.RelayHub
import dev.oldtown.android.ui.components.Avatar
import dev.oldtown.android.ui.components.ButtonKind
import dev.oldtown.android.ui.components.ErrorState
import dev.oldtown.android.ui.components.GhostIcon
import dev.oldtown.android.ui.components.OtButton
import dev.oldtown.android.ui.components.OtIcons
import dev.oldtown.android.ui.components.SectionLabel
import dev.oldtown.android.ui.theme.Ot
import dev.oldtown.core.OtException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.TimeoutCancellationException
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

@Composable
fun MyPhoto(hub: HubState, initialError: UserError? = null) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val me = hub.me
    val photo = hub.photos.mine
    var picked by remember { mutableStateOf<Bitmap?>(null) }
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf(initialError) }
    var retry by remember { mutableStateOf<(() -> Unit)?>(null) }
    val errorContext = ErrorContext(ErrorPlace.PHOTO, admin = hub.isAdmin)

    LaunchedEffect(error) {
        if (error?.display == ErrorDisplay.BRIEF) {
            delay(BRIEF_MS)
            error = null
        }
    }

    fun save(bytes: ByteArray?) {
        busy = true
        error = null
        retry = null
        scope.launch {
            val failure = try {
                RelayHub.setPhoto(context, bytes)
                null
            } catch (e: OtException) {
                userError(e, errorContext)
            } catch (_: TimeoutCancellationException) {
                userError(ErrorKind.UNAVAILABLE, errorContext)
            }
            busy = false
            picked = null
            error = failure
            if (failure != null) retry = { save(bytes) }
        }
    }

    val picker = rememberLauncherForActivityResult(ActivityResultContracts.PickVisualMedia()) { uri ->
        if (uri == null) return@rememberLauncherForActivityResult
        error = null
        scope.launch {
            val image = withContext(Dispatchers.IO) { ProfilePhoto.decode(context, uri) }
            if (image == null) error = userError(ErrorKind.FILE_UNREADABLE, errorContext) else picked = image
        }
    }

    SectionLabel("Ma photo")
    SettingsCard {
        Row(
            Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 12.dp).testTag("my-photo"),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Avatar(
                DeviceKind.PERSON,
                avatarColor(me?.userId.orEmpty()),
                size = 56.dp,
                initials = initial(me?.name.orEmpty()),
                photo = photo,
            )
            Spacer(Modifier.width(14.dp))
            Text(
                me?.name.orEmpty(),
                style = MaterialTheme.typography.bodyMedium.copy(fontWeight = FontWeight.Medium),
                color = Ot.colors.foreground,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.weight(1f),
            )
            if (photo != null) {
                GhostIcon(OtIcons.Trash, "Retirer la photo", { if (!busy) save(null) })
            }
            OtButton(
                if (photo == null) "Choisir" else "Changer",
                { picker.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly)) },
                enabled = !busy,
                kind = ButtonKind.Primary,
                modifier = Modifier.testTag("photo-pick"),
            )
        }
    }
    error?.let { e ->
        Column(Modifier.padding(horizontal = 4.dp)) {
            ErrorState(e, onAction = { action ->
                val again = retry
                error = null
                retry = null
                if (action == ErrorAction.RETRY) again?.invoke()
            }, onDismiss = {
                error = null
                retry = null
            })
        }
    }

    picked?.let { image ->
        PhotoCropDialog(
            image,
            busy,
            onCancel = { picked = null },
            onSave = { crop ->
                busy = true
                scope.launch {
                    val bytes = withContext(Dispatchers.Default) { ProfilePhoto.encode(image, crop) }
                    if (bytes == null) {
                        busy = false
                        picked = null
                        error = userError(ErrorKind.FILE_UNREADABLE, errorContext)
                    } else {
                        save(bytes)
                    }
                }
            },
        )
    }
}

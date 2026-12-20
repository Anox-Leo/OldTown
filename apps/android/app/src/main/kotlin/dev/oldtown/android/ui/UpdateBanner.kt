package dev.oldtown.android.ui

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import dev.oldtown.android.ui.components.Banner
import dev.oldtown.android.ui.components.BannerKind
import dev.oldtown.android.ui.components.ErrorDetails
import dev.oldtown.android.update.UpdateTexts
import dev.oldtown.android.update.Updating
import dev.oldtown.core.UpdateOffer

fun updateDismissKey(offer: UpdateOffer): String = "update:${offer.version}"

@Composable
fun UpdateBanner(
    offer: UpdateOffer?,
    updating: Updating,
    admin: Boolean,
    dismissed: Boolean,
    onUpdate: () -> Unit,
    onConfirm: () -> Unit,
    onDismiss: () -> Unit,
    onDismissNotice: () -> Unit,
) {
    when (updating) {
        is Updating.Downloading -> Banner(UpdateTexts.progress(updating.percent))
        Updating.Installing -> Banner(UpdateTexts.progress(100))
        Updating.Restarting -> Banner(UpdateTexts.RESTARTING)
        is Updating.Confirm -> Column(Modifier.testTag("update-confirm")) {
            Banner(UpdateTexts.WAITING, BannerKind.Info, UpdateTexts.CONTINUE, onAction = onConfirm, onDismiss = onDismissNotice)
        }
        is Updating.Failed -> Column(Modifier.testTag("update-failed")) {
            Banner(
                UpdateTexts.FAILED,
                BannerKind.Warning,
                if (offer != null) UpdateTexts.RETRY else null,
                onAction = onUpdate.takeIf { offer != null },
                onDismiss = onDismissNotice,
            )
            if (admin) ErrorDetails(updating.detail, Modifier.padding(start = 14.dp, top = 4.dp))
        }
        Updating.Idle -> if (offer != null && !dismissed) {
            Column(Modifier.testTag("update-ready")) {
                Banner(UpdateTexts.READY, BannerKind.Info, UpdateTexts.ACTION, onAction = onUpdate, onDismiss = onDismiss)
            }
        }
    }
}

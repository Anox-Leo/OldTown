package dev.oldtown.android.ui.admin

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import dev.oldtown.android.relay.HubState
import dev.oldtown.android.relay.RelayHub
import dev.oldtown.android.ui.ErrorContext
import dev.oldtown.android.ui.ErrorPlace
import dev.oldtown.android.ui.UserError
import dev.oldtown.android.ui.attempt
import dev.oldtown.android.ui.components.Banner
import dev.oldtown.android.ui.components.BannerKind
import dev.oldtown.android.ui.components.ButtonKind
import dev.oldtown.android.ui.components.Divider
import dev.oldtown.android.ui.components.ErrorDetails
import dev.oldtown.android.ui.components.ErrorState
import dev.oldtown.android.ui.components.GhostIcon
import dev.oldtown.android.ui.components.ListRow
import dev.oldtown.android.ui.components.OtButton
import dev.oldtown.android.ui.components.OtCard
import dev.oldtown.android.ui.components.OtIcons
import dev.oldtown.android.ui.components.SectionLabel
import dev.oldtown.android.ui.components.TopBar
import dev.oldtown.android.ui.theme.Ot
import dev.oldtown.android.update.DeviceStatus
import dev.oldtown.android.update.Release
import dev.oldtown.android.update.TrackedDevice
import dev.oldtown.android.update.Updater
import dev.oldtown.android.update.Verdict
import dev.oldtown.android.update.buildLabel
import dev.oldtown.android.update.isNewerRelease
import dev.oldtown.android.update.seenLabel
import dev.oldtown.android.update.trackedDevices
import dev.oldtown.android.update.verdictDetail
import dev.oldtown.android.update.versionCode
import dev.oldtown.core.UpdateOffer
import kotlinx.coroutines.launch
import java.io.IOException

sealed interface UpdateStep {
    data object Idle : UpdateStep
    data class Checking(val percent: Int?) : UpdateStep
    data class Confirm(val release: Release, val devices: Int) : UpdateStep
    data object Sending : UpdateStep
    data class Sent(val devices: Int) : UpdateStep
    data class Problem(val text: String, val detail: String?) : UpdateStep
}

@Composable
fun UpdatesScreen(hub: HubState, onBack: () -> Unit) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val (users, usersError, load, dismissUsers) = rememberUsers(hub)
    var latest by remember { mutableStateOf<Release?>(null) }
    var step by remember { mutableStateOf<UpdateStep>(UpdateStep.Idle) }

    suspend fun readLatest() {
        try {
            latest = Updater.latest()
            step = when {
                latest == null -> UpdateStep.Problem("Aucune version publiée lisible.", null)
                step is UpdateStep.Problem -> UpdateStep.Idle
                else -> step
            }
        } catch (e: IOException) {
            step = UpdateStep.Problem("Dernière version illisible.", e.message)
        }
    }

    LaunchedEffect(Unit) { readLatest() }

    fun offer(version: String, sha: ByteArray, again: Boolean) {
        if (step == UpdateStep.Sending) return
        step = UpdateStep.Sending
        scope.launch {
            val here = ErrorContext(ErrorPlace.ADMIN, admin = true)
            var sent = 0u
            var unread: UserError? = null
            val problem = try {
                attempt(here) { sent = RelayHub.client(context).offerUpdate(version, sha, again) }
            } finally {
                unread = attempt(here) { RelayHub.reloadProposal(context) }
            }
            step = when {
                problem != null -> UpdateStep.Problem("Proposition non envoyée.", problem.detail)
                unread != null -> UpdateStep.Problem("Proposition envoyée, mais son suivi est illisible.", unread?.detail)
                else -> UpdateStep.Sent(sent.toInt())
            }
            load()
        }
    }

    fun check(release: Release) = scope.launch {
        step = UpdateStep.Checking(null)
        step = try {
            when (val v = Updater.verifyForProposal(context, release) { step = UpdateStep.Checking(it) }) {
                Verdict.Install -> {
                    val code = versionCode(release.version)
                    val lagging = trackedDevices(users.orEmpty(), hub.me?.userId, code).count { it.status == DeviceStatus.Lagging }
                    UpdateStep.Confirm(release, lagging)
                }
                else -> UpdateStep.Problem("Cette version ne peut pas être proposée.", verdictDetail(v))
            }
        } catch (e: IOException) {
            UpdateStep.Problem("Téléchargement impossible.", e.message)
        }
    }

    Column(Modifier.fillMaxSize()) {
        TopBar("Mises à jour", onBack) {
            GhostIcon(OtIcons.Refresh, "Actualiser", {
                scope.launch {
                    readLatest()
                    load()
                }
            })
        }
        usersError?.let {
            ErrorState(it, onAction = { scope.launch { load() } }, onDismiss = dismissUsers, modifier = Modifier.padding(horizontal = 16.dp))
        }
        UpdatesContent(
            latest = latest,
            proposal = hub.proposal,
            tracked = trackedDevices(users.orEmpty(), hub.me?.userId, hub.proposal?.versionCode?.toInt()),
            step = step,
            now = System.currentTimeMillis(),
            onCheck = { latest?.let { check(it) } },
            onPropose = { r -> offer(r.version, r.sha256, again = false) },
            onAgain = { p -> offer(p.version, p.sha256, again = true) },
            onDismiss = { step = UpdateStep.Idle },
        )
    }
}

@Composable
fun UpdatesContent(
    latest: Release?,
    proposal: UpdateOffer?,
    tracked: List<TrackedDevice>,
    step: UpdateStep,
    now: Long,
    onCheck: () -> Unit,
    onPropose: (Release) -> Unit,
    onAgain: (UpdateOffer) -> Unit,
    onDismiss: () -> Unit,
) {
    Column(
        Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(horizontal = 16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        SectionLabel("Version")
        OtCard(padding = PaddingValues(0.dp)) {
            ListRow("Dernière version publiée", subtitle = latest?.let { "OldTown ${it.version}" } ?: "…")
            Divider()
            ListRow("Proposée aux appareils", subtitle = proposal?.let { "OldTown ${it.version}" } ?: "aucune")
        }
        when (step) {
            UpdateStep.Idle -> {
                OtButton(
                    "Vérifier et proposer",
                    onCheck,
                    Modifier.fillMaxWidth().testTag("update-check"),
                    enabled = isNewerRelease(latest, proposal),
                )
            }
            is UpdateStep.Checking -> OtButton(
                step.percent?.let { "Vérification… $it %" } ?: "Vérification…",
                {},
                Modifier.fillMaxWidth(),
                loading = true,
            )
            is UpdateStep.Confirm -> {
                val n = step.devices
                Banner("Version ${step.release.version} vérifiée : même clé et même appli que cet appareil.")
                OtButton(
                    "Proposer OldTown ${step.release.version} à $n appareil" + if (n > 1) "s" else "",
                    { onPropose(step.release) },
                    Modifier.fillMaxWidth().testTag("update-propose"),
                )
                OtButton("Annuler", onDismiss, Modifier.fillMaxWidth(), kind = ButtonKind.Secondary)
            }
            UpdateStep.Sending -> OtButton("Envoi…", {}, Modifier.fillMaxWidth(), loading = true)
            is UpdateStep.Sent -> Banner(
                "Proposée à ${step.devices} appareil" + if (step.devices > 1) "s." else ".",
                onDismiss = onDismiss,
            )
            is UpdateStep.Problem -> Column {
                Banner(step.text, BannerKind.Warning, onDismiss = onDismiss)
                step.detail?.let { ErrorDetails(it, Modifier.padding(start = 14.dp, top = 4.dp)) }
            }
        }

        if (tracked.isNotEmpty()) {
            SectionLabel("Téléphones et tablettes")
            OtCard(padding = PaddingValues(0.dp)) {
                tracked.forEachIndexed { i, t ->
                    if (i > 0) Divider()
                    ListRow(
                        "${t.person} · ${t.device.name}",
                        subtitle = listOf(
                            buildLabel(t.device.appBuild),
                            seenLabel(t.device.lastSeenAtMs, t.device.online, now),
                            t.status.label,
                        ).joinToString(" · "),
                        modifier = Modifier.testTag("update-device"),
                    )
                }
            }
        }
        if (proposal != null && tracked.any { it.status == DeviceStatus.Lagging }) {
            OtButton(
                "Proposer à nouveau",
                { onAgain(proposal) },
                Modifier.fillMaxWidth().testTag("update-again"),
                kind = ButtonKind.Secondary,
                enabled = step != UpdateStep.Sending,
            )
        }
        Text(
            "Les appareils qui ne se mettent pas à jour d'eux-mêmes s'installent à la main une première fois.",
            style = MaterialTheme.typography.bodySmall,
            color = Ot.colors.muted,
        )
        Spacer(Modifier.height(24.dp))
    }
}

# Privacy policy of the OldTown extension

Last updated: 2026-12-28.

OldTown sends texts, links and files between a person's own devices and
the people they are linked to, through a relay chosen by the user (their
own, or the one of the person who invited them). The authors of OldTown
run no server for it, receive no data, and include no analytics, no
advertising and no tracking.

## What the extension handles

| Data | Why | Where it goes |
| --- | --- | --- |
| Texts, links, page addresses, images and files you choose to send, and those you receive | To deliver them | End-to-end encrypted to the recipients, through the relay, which cannot read them |
| The clipboard | Read only on the *send the clipboard* shortcut and on *Coller mon invitation* (paste my invitation); written only when you click a copy button | Same as above when sent; an invitation is read locally, then sent to its relay when you enter |
| The camera | Only after a click on *Allumer la caméra*, to read the QR code of your phone; turned off as soon as it is read, or when you leave the page | Images are decoded locally, never stored nor sent |
| One-time codes relayed to you | To show them and, if you allowed it, fill the code field of the active page | Stay in your browser; the page's address is compared with the sender's site locally |
| Names of people and devices, optional profile photo | To show who writes | Names are visible to the relay; the photo is end-to-end encrypted |
| Encryption keys and recent history | To work and to show conversations | Stay in your browser, encrypted at rest |

The relay, and whoever hosts it, can see names of devices and people, who
sends to whom, when, sizes and IP addresses. It never sees content.

The extension does not collect browsing history. It reads the address or
the content of a page only when you send it, or, for one-time codes, to
find the code field once you have granted access.

## Firefox

Firefox lists the data an extension transmits, encrypted or not, and asks
for your consent. Nothing goes to Mozilla or to the authors: only to the
relay and the recipients you choose.

| Category in Firefox | What it covers | Asked |
| --- | --- | --- |
| Personal communications | Messages and files you send | At installation |
| Personally identifying information | Names of people and devices, readable by the relay; the optional photo, encrypted | At installation |
| Website content | The image, link or text of a page you choose to send | At first use |
| Browsing activity | The address of a page, when you send it | At first use |

Mozilla checks and signs each version. Firefox looks for updates on GitHub,
which sees the IP address of the request, as for any download.

## Sharing, retention, deletion

- Nothing is sold, nor used for advertising, credit or any purpose other
  than the one above. Nothing is sent to third parties beyond the relay
  and the recipients you choose.
- The relay deletes messages once delivered, or after a delay set by its
  host (7 days by default).
- Clear the history in the settings, or remove the extension to delete
  everything it stores in the browser.

The use of information received from Google APIs will adhere to the Chrome
Web Store User Data Policy, including the Limited Use requirements.

## Contact

Open an issue on <https://github.com/Anox-Leo/OldTown/issues>, or use the
private reporting described in [SECURITY.md](SECURITY.md) for a
vulnerability. The threat model is in the same file.

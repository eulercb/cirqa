import { days, repeatLabel } from "./alarms";
import { GarminClient } from "./garmin/client";
import { AlarmSync } from "./garmin/sync";
import { MAX_ALARMS, type BandAlarm } from "./garmin/fit";
import { type BandDevice, type BluetoothAccess } from "./garmin/transport";
const escape = (s: string) =>
  s.replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ]!,
  );
export function initBandUI(notify: (text: string) => void) {
  const client = new GarminClient();
  let connecting = false;
  let permittedBands: BandDevice[] = [];
  let permissionState: "loading" | "ready" | "unsupported" | "failed" =
    "loading";
  let error = "";
  let message = "Connect your CIRQA to read its alarms.";
  let editorAlarm: BandAlarm | undefined;
  let editorFingerprint = "";
  let deleteFingerprint = "";
  let deleting: BandAlarm | undefined;
  const root = document.createElement("section");
  root.className = "band-alarms";
  root.setAttribute("aria-labelledby", "band-alarms-title");
  root.innerHTML = `<div class="section-heading"><div><h2 id="band-alarms-title">On your band</h2><p>Garmin CIRQA · Experimental sync</p></div><span class="band-badge" id="band-badge">Disconnected</span></div><p id="band-message" role="status"></p><p id="band-error" class="error" role="alert"></p><div class="saved-bands"><p id="saved-bands-message"></p><div id="saved-band-list"></div><div class="band-toolbar"><button class="secondary" id="refresh-bands">Refresh allowed bands</button><button class="secondary" id="choose-band">Find and allow band</button></div></div><div class="band-toolbar"><button class="secondary" id="read-band">Read from band</button><button class="primary" id="add-band">＋ Add band alarm</button><button class="secondary" id="disconnect-band">Disconnect</button></div><div id="band-alarm-list"></div><p class="hint">Band times use the band’s local clock. Labels in local plans stay on this browser. Up to 10 alarms; the band confirms supported settings.</p>`;
  document.querySelector(".alarm-section")!.before(root);
  const dialogs = document.createElement("div");
  dialogs.innerHTML = `<dialog id="band-editor" aria-labelledby="band-editor-title"><form id="band-form"><div class="dialog-heading"><h2 id="band-editor-title">New band alarm</h2><button class="icon-button" type="button" id="band-editor-close" aria-label="Close band alarm editor">×</button></div><label class="field">Band alarm time<input id="band-time" type="time" required value="07:00"></label><fieldset><legend>Band repeat days</legend><div class="days">${days.map((day, i) => `<label><input type="checkbox" name="band-day" value="${i}"><span>${day}</span></label>`).join("")}</div><p class="hint">No days selected means a once-only alarm.</p></fieldset><label class="enabled-field">Enabled on band<input type="checkbox" id="band-enabled" checked role="switch"></label><p class="hint">Saving writes to your band, then reads its alarms back to confirm. Keep the band nearby and this app open.</p><p class="error" role="alert" id="band-editor-error"></p><div class="dialog-actions"><button class="secondary" type="button" id="band-editor-cancel">Cancel</button><button class="primary" id="band-save">Save to band</button></div></form></dialog><dialog id="band-delete" aria-labelledby="band-delete-title"><h2 id="band-delete-title">Delete from band?</h2><p id="band-delete-description"></p><p>This updates the band’s alarm list. Other alarms will be kept.</p><p class="error" role="alert" id="band-delete-error"></p><div class="dialog-actions"><button class="secondary" id="band-delete-cancel">Keep band alarm</button><button class="danger" id="band-delete-confirm">Delete from band</button></div></dialog>`;
  document.body.append(dialogs);
  const $ = <T extends HTMLElement = HTMLElement>(id: string) =>
    document.getElementById(id) as T;
  const sync = new AlarmSync(client, render);
  const editor = $<HTMLDialogElement>("band-editor"),
    deleteDialog = $<HTMLDialogElement>("band-delete");
  const supported = () => window.isSecureContext && "bluetooth" in navigator;
  function render() {
    const busy = connecting || sync.busy;
    const connected = client.connected;
    $("connect").textContent = connecting
      ? "Connecting…"
      : connected
        ? "Connection details"
        : permittedBands.length === 1
          ? "Reconnect band"
          : "Connect band";
    $<HTMLButtonElement>("connect").disabled = busy;
    $<HTMLButtonElement>("choose-band").disabled = busy || connected;
    $<HTMLButtonElement>("refresh-bands").disabled =
      busy || permissionState === "loading";
    $("saved-bands-message").textContent =
      permissionState === "loading"
        ? "Checking this browser’s previously allowed bands…"
        : permissionState === "unsupported"
          ? "This browser cannot list previously allowed bands. Use Find and allow band to select your CIRQA."
          : permissionState === "failed"
            ? "Could not check browser device permissions. Refresh the list or use Find and allow band."
            : permittedBands.length
              ? "Previously allowed by this browser. Reconnect directly without opening the device chooser. The band must still be nearby and accepting Bluetooth connections."
              : "No CIRQA has been allowed for this site in this browser. Android’s paired-device list is separate. Use Find and allow band while CIRQA is discoverable to grant access once.";
    $("saved-band-list").innerHTML = permittedBands
      .map(
        (band, i) =>
          `<button class="secondary" data-permitted-index="${i}" ${busy || connected ? "disabled" : ""}>Reconnect ${escape(band.name || "CIRQA Smart Band")}${permittedBands.length > 1 ? ` (${i + 1})` : ""}</button>`,
      )
      .join("");
    document.querySelector(".connection")!.textContent = connected
      ? `Connected · Software ${client.version || "unknown"}`
      : "Band not connected";
    $("band-badge").textContent = connecting
      ? "Connecting"
      : connected
        ? "Connected"
        : "Disconnected";
    $("band-badge").classList.toggle("is-connected", connected);
    $("band-message").textContent = busy
      ? connecting
        ? "Choose your band and complete any Bluetooth pairing prompt."
        : "Communicating with your band… Keep this app open."
      : message;
    $("band-error").textContent = error;
    $<HTMLButtonElement>("read-band").disabled = !connected || busy;
    $<HTMLButtonElement>("add-band").disabled =
      !connected ||
      busy ||
      !sync.snapshot ||
      sync.snapshot.alarms.length >= MAX_ALARMS;
    $<HTMLButtonElement>("disconnect-band").disabled = !connected;
    $<HTMLButtonElement>("pair-band").disabled = busy;
    $("pair-band").textContent = connected
      ? "Read band alarms"
      : "Connect with Bluetooth";
    for (const control of document.querySelectorAll<
      HTMLInputElement | HTMLButtonElement
    >("#band-form input, #band-form button, #band-delete button"))
      control.disabled = sync.busy;
    const snapshot = sync.snapshot;
    $("band-alarm-list").innerHTML = snapshot
      ? snapshot.alarms.length
        ? snapshot.alarms
            .map(
              (alarm) =>
                `<article class="alarm-card" data-band-slot="${alarm.slot}"><div class="alarm-time">${alarm.time}</div><div class="alarm-info"><h3>Band alarm ${alarm.slot + 1}</h3><p>${escape(repeatLabel(alarm.days))}</p><small>Read from band${sync.lastRead ? " · " + escape(sync.lastRead.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })) : ""}</small></div><button class="toggle" role="switch" aria-checked="${alarm.enabled}" aria-label="${alarm.enabled ? "Disable" : "Enable"} band alarm ${alarm.slot + 1}" data-band-action="toggle" ${busy || !connected ? "disabled" : ""}><span></span></button><div class="card-actions"><button class="icon-button" data-band-action="edit" aria-label="Edit band alarm ${alarm.slot + 1}" ${busy || !connected ? "disabled" : ""}>✎</button><button class="icon-button delete-icon" data-band-action="delete" aria-label="Delete band alarm ${alarm.slot + 1}" ${busy || !connected ? "disabled" : ""}>×</button></div></article>`,
            )
            .join("")
        : '<div class="band-empty">Your band reports no alarms. Add one to start a routine.</div>'
      : `<div class="band-empty">${supported() ? "No confirmed band alarms loaded." : "Use Chrome on Android or a desktop browser with Web Bluetooth. Safari on iPhone does not support it."}</div>`;
  }
  client.onDisconnect = () => {
    sync.invalidate();
    message = "Disconnected. Read the band again after reconnecting.";
    render();
  };
  async function read() {
    error = "";
    try {
      await sync.read();
      message = `${sync.snapshot!.alarms.length} alarm${sync.snapshot!.alarms.length === 1 ? "" : "s"} read from your band.`;
    } catch (e) {
      error = (e as Error).message;
      message = "Band state could not be confirmed.";
    }
    render();
  }
  async function refreshPermittedBands() {
    const bluetooth = (navigator as unknown as { bluetooth?: BluetoothAccess })
      .bluetooth;
    if (!supported() || !bluetooth?.getDevices) {
      permittedBands = [];
      permissionState = "unsupported";
      render();
      return;
    }
    permissionState = "loading";
    render();
    try {
      const devices = await bluetooth.getDevices();
      permittedBands = devices.filter(
        (band, index) =>
          band.name === "CIRQA Smart Band" &&
          devices.findIndex((other) => other.id === band.id) === index,
      );
      permissionState = "ready";
    } catch {
      permittedBands = [];
      permissionState = "failed";
    }
    render();
  }
  async function connect(permittedDevice?: BandDevice, chooseNew = false) {
    if (!supported()) {
      error =
        "Web Bluetooth requires HTTPS and a supported browser, such as Chrome on Android or desktop. Safari on iPhone does not support it.";
      render();
      return;
    }
    if (connecting || sync.busy) return;
    if (client.connected) {
      await read();
      return;
    }
    if (!chooseNew && !permittedDevice) {
      if (permittedBands.length === 1) permittedDevice = permittedBands[0];
      else if (permittedBands.length > 1) {
        $("saved-band-list").scrollIntoView({
          behavior: "smooth",
          block: "center",
        });
        notify("Choose which allowed band to reconnect below.");
        return;
      }
    }
    connecting = true;
    error = "";
    render();
    try {
      await client.connect(
        (navigator as unknown as { bluetooth: BluetoothAccess }).bluetooth,
        permittedDevice,
      );
      connecting = false;
      await read();
    } catch (e) {
      error =
        (e as Error).name === "NotFoundError"
          ? "No band was selected. Android pairing does not grant this site permission. Make CIRQA discoverable and use Find and allow band, or reconnect a previously allowed band."
          : (e as Error).name === "NetworkError"
            ? "The band is not reachable. Keep it nearby, pause other companion apps, and make sure it is accepting Bluetooth connections. Android pairing alone does not guarantee that it is connectable."
            : (e as Error).name === "SecurityError"
              ? "Browser access to this band or its Garmin service was denied. Use Find and allow band to grant access again."
              : (e as Error).message;
      message = "Connection was not completed.";
    } finally {
      connecting = false;
      render();
      void refreshPermittedBands();
    }
  }
  async function change(
    edit: (alarms: BandAlarm[]) => BandAlarm[],
    errorElement?: HTMLElement,
  ) {
    error = "";
    if (errorElement) errorElement.textContent = "";
    try {
      await sync.change(edit);
      message = "Changes confirmed by reading the alarms back from your band.";
      notify("Band alarms updated and verified");
      render();
      return true;
    } catch (e) {
      error = (e as Error).message;
      if (errorElement) errorElement.textContent = error;
      message = sync.snapshot
        ? "Review the band’s current alarm list."
        : "Band state is unconfirmed. Read it before trying again.";
      render();
      return false;
    }
  }
  function openEditor(alarm?: BandAlarm) {
    editorAlarm = alarm;
    editorFingerprint = sync.snapshot?.fingerprint ?? "";
    $("band-editor-title").textContent = alarm
      ? "Edit band alarm"
      : "New band alarm";
    $<HTMLInputElement>("band-time").value = alarm?.time ?? "07:00";
    $<HTMLInputElement>("band-enabled").checked = alarm?.enabled ?? true;
    document
      .querySelectorAll<HTMLInputElement>('input[name="band-day"]')
      .forEach(
        (input) =>
          (input.checked = alarm?.days.includes(Number(input.value)) ?? false),
      );
    $("band-editor-error").textContent = "";
    editor.showModal();
  }
  $("saved-band-list").onclick = (event) => {
    const button = (event.target as HTMLElement).closest<HTMLButtonElement>(
      "[data-permitted-index]",
    );
    if (!button || button.disabled) return;
    const band = permittedBands[Number(button.dataset.permittedIndex)];
    if (band) void connect(band);
  };
  $("choose-band").onclick = () => void connect(undefined, true);
  $("refresh-bands").onclick = () => void refreshPermittedBands();
  $("add-band").onclick = () => openEditor();
  $("read-band").onclick = () => void read();
  $("disconnect-band").onclick = () => {
    client.disconnect();
    connecting = false;
    render();
  };
  $("connect").onclick = () => {
    if (client.connected) $<HTMLDialogElement>("band-dialog").showModal();
    else void connect();
  };
  $("band-nav").onclick = () => $<HTMLDialogElement>("band-dialog").showModal();
  $("pair-band").onclick = () => {
    $<HTMLDialogElement>("band-dialog").close();
    void connect();
  };
  $("band-editor-close").onclick = $("band-editor-cancel").onclick = () => {
    if (!sync.busy) editor.close();
  };
  editor.addEventListener("cancel", (e) => {
    if (sync.busy) e.preventDefault();
  });
  deleteDialog.addEventListener("cancel", (e) => {
    if (sync.busy) e.preventDefault();
  });
  $("band-form").onsubmit = async (event) => {
    event.preventDefault();
    if (!sync.snapshot || sync.snapshot.fingerprint !== editorFingerprint) {
      $("band-editor-error").textContent =
        "Band state changed. Close this editor, read the band, and reopen the alarm before saving.";
      return;
    }
    const time = $<HTMLInputElement>("band-time").value;
    const days = Array.from(
      document.querySelectorAll<HTMLInputElement>(
        'input[name="band-day"]:checked',
      ),
      (input) => Number(input.value),
    );
    const enabled = $<HTMLInputElement>("band-enabled").checked;
    const selected = editorAlarm;
    if (
      await change((list) => {
        if (selected) {
          if (!list.some((a) => a.slot === selected.slot))
            throw Error("This alarm no longer exists. Read the band again.");
          return list.map((a) =>
            a.slot === selected.slot ? { ...a, time, days, enabled } : a,
          );
        }
        const slot = Array.from({ length: MAX_ALARMS }, (_, i) => i).find(
          (i) => !list.some((a) => a.slot === i),
        );
        if (slot === undefined) throw Error("All band alarm slots are in use");
        return [
          ...list,
          {
            id: `band-${slot}`,
            slot,
            label: `Band alarm ${slot + 1}`,
            time,
            days,
            enabled,
          },
        ];
      }, $("band-editor-error"))
    )
      editor.close();
  };
  $("band-alarm-list").onclick = (event) => {
    const button = (event.target as HTMLElement).closest<HTMLButtonElement>(
      "[data-band-action]",
    );
    if (!button || button.disabled) return;
    const slot = Number(
      button.closest<HTMLElement>("[data-band-slot]")!.dataset.bandSlot,
    );
    const alarm = sync.snapshot?.alarms.find((a) => a.slot === slot);
    if (!alarm) return;
    if (button.dataset.bandAction === "edit") openEditor(alarm);
    if (button.dataset.bandAction === "toggle")
      void change((list) =>
        list.map((a) => (a.slot === slot ? { ...a, enabled: !a.enabled } : a)),
      );
    if (button.dataset.bandAction === "delete") {
      deleting = alarm;
      deleteFingerprint = sync.snapshot?.fingerprint ?? "";
      $("band-delete-description").textContent =
        `Remove the ${alarm.time} alarm from your CIRQA?`;
      $("band-delete-error").textContent = "";
      deleteDialog.showModal();
    }
  };
  $("band-delete-cancel").onclick = () => {
    if (!sync.busy) deleteDialog.close();
  };
  $("band-delete-confirm").onclick = async () => {
    const selected = deleting;
    if (!selected) return;
    if (!sync.snapshot || sync.snapshot.fingerprint !== deleteFingerprint) {
      $("band-delete-error").textContent =
        "Band state changed. Close this dialog and review the band before deleting.";
      return;
    }
    if (
      await change(
        (list) => list.filter((a) => a.slot !== selected.slot),
        $("band-delete-error"),
      )
    )
      deleteDialog.close();
  };
  render();
  void refreshPermittedBands();
}

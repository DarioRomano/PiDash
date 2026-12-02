// Two short lists the dashboard asks with: Bluetooth devices to connect or
// disconnect, and restarting or shutting down.
import { t } from "./i18n";
import type { Menu } from "./menu";
import { postJSON, sayRefusal, toast, UNREACHABLE } from "./notify";
import type { RailItem } from "./rail";
import { BLUETOOTH_GLYPH, BLUETOOTH_ID } from "./tiles";

interface BluetoothDevice {
  address: string;
  name: string;
  paired: boolean;
  connected: boolean;
  battery?: number;
}
interface BluetoothStatus {
  available: boolean;
  on: boolean;
  /** The Pi is looking for devices nearby. */
  searching?: boolean;
  devices: BluetoothDevice[];
}

/** One line of the list: what it says, and what OK does. */
interface Entry {
  key: string;
  label: string;
  hint: string;
  run: () => void | Promise<void>;
}

/**
 * Bluetooth on the TV, without a trip through the settings: the devices the
 * Pi knows, to connect or disconnect; looking for new ones, which turn up in
 * the list as they are found, to pair; and Bluetooth itself, on or off.
 * Forgetting a device is left to the settings.
 */
export class QuickBluetooth {
  private status: BluetoothStatus | null = null;
  private asked = 0;
  /** The address of the device being connected, disconnected or paired, or "power"/"search". */
  private busy = "";
  private showing = false;
  /** Which line the highlight is on, by what it is: it stays there as devices come and go. */
  private at = "";
  /** The devices found nearby, in the order they turned up: the list does not jump about. */
  private order: string[] = [];
  /** This list started a search, and ends it when it closes. */
  private searched = false;
  private timer = 0;
  /** The lines as last shown, to tell which one the highlight was moved to. */
  private shown: Entry[] = [];
  /** Opened, and waiting for the Pi's answer before it can show anything. */
  private pending = false;

  constructor(
    private menu: Menu,
    /** What is known has changed: the tiles that show it are to be drawn anew. */
    private onChange: () => void,
    private openSettings: (category: string) => void,
  ) {}

  get available() {
    return !!this.status?.available;
  }

  /**
   * The menu was closed, by whatever means. Choosing a line closes it too,
   * for a moment, before the list is shown again: only if it stays closed
   * is a search this list started ended.
   */
  closed() {
    this.showing = false;
    this.pending = false;
    window.setTimeout(() => {
      if (this.showing) return;
      window.clearTimeout(this.timer);
      if (this.searched) {
        this.searched = false;
        void postJSON("/api/bluetooth/search", { on: false }).catch(() => {});
      }
    }, 0);
  }

  private paired() {
    return (this.status?.devices ?? []).filter((d) => d.paired);
  }

  /** The Bluetooth button, for the app row and the photo's bar: it names what is connected. */
  item(): RailItem {
    const on = this.paired()
      .filter((d) => d.connected)
      .map((d) => (d.battery !== undefined ? `${d.name} · ${d.battery} %` : d.name));
    return { id: BLUETOOTH_ID, label: "Bluetooth", glyph: BLUETOOTH_GLYPH, sub: !this.status?.on ? t("Off") : on.length ? on.join(", ") : undefined };
  }

  /** Asks the Pi for its Bluetooth devices, at most every few seconds. */
  async look(force = false) {
    if (!force && Date.now() - this.asked < 8000) return;
    this.asked = Date.now();
    try {
      const res = await fetch("/api/bluetooth", { cache: "no-store" });
      if (!res.ok) return;
      const before = JSON.stringify(this.status);
      this.status = (await res.json()) as BluetoothStatus;
      if (JSON.stringify(this.status) !== before) this.onChange();
    } catch {
      /* the next look will tell */
    }
  }

  /** Opens the list, and brings it up to date once the Pi has been asked. */
  open() {
    this.at = "";
    this.order = [];
    this.shown = [];
    this.pending = true;
    this.show();
    void this.look(true).then(() => {
      if (this.showing || this.pending) this.refresh();
    });
  }

  /** Shows the list anew, unless something is being done (which shows itself). */
  private refresh() {
    if (!this.busy) this.show();
  }

  /** While the list is open the Pi is asked again every few seconds, often while it looks for devices. */
  private keepLooking() {
    window.clearTimeout(this.timer);
    this.timer = window.setTimeout(
      async () => {
        if (!this.showing) return;
        await this.look(true);
        if (this.showing) this.refresh();
      },
      this.status?.searching ? 2000 : 5000,
    );
  }

  private entries(): Entry[] {
    const st = this.status!;
    const busy = this.busy;
    const out: Entry[] = [];
    for (const d of this.paired()) {
      out.push({
        key: "d:" + d.address,
        label: d.name,
        hint:
          d.address === busy
            ? t(d.connected ? "Disconnecting…" : "Connecting…")
            : d.connected
              ? t("Connected") + (d.battery !== undefined ? "  ·  " + t("battery {n} %", { n: d.battery }) : "") + "  ·  " + t("OK disconnects")
              : t("Not connected") + "  ·  " + t("OK connects"),
        run: () => this.act(d.address, `/api/bluetooth/${d.connected ? "disconnect" : "connect"}`, { address: d.address }),
      });
    }
    if (!st.on) {
      out.push({ key: "power", label: t("Switch Bluetooth on"), hint: busy === "power" ? t("Switching on…") : "", run: () => this.act("power", "/api/bluetooth/power", { on: true }) });
      return out.concat(this.toSettings());
    }
    // Found nearby, newest last.
    const nearby = st.devices.filter((d) => !d.paired);
    for (const d of nearby) if (!this.order.includes(d.address)) this.order.push(d.address);
    nearby.sort((a, b) => this.order.indexOf(a.address) - this.order.indexOf(b.address));
    for (const d of nearby) {
      out.push({
        key: "n:" + d.address,
        label: d.name,
        hint: d.address === busy ? t("Pairing… Keep it in pairing mode.") : t("Found nearby") + "  ·  " + t("OK pairs"),
        run: () => this.act(d.address, "/api/bluetooth/pair", { address: d.address }, t("{name} is paired. It connects by itself when it is switched on.", { name: d.name })),
      });
    }
    out.push(
      st.searching
        ? {
            key: "search",
            label: t("Stop looking"),
            hint: nearby.length
              ? t("Still looking. Choose a device above to pair it.")
              : t("Looking… Put the device into pairing mode: on most controllers, hold the pairing button until the light flashes quickly."),
            run: () => this.search(false),
          }
        : {
            key: "search",
            label: t("Look for new devices"),
            hint: t("Controllers, headphones, speakers and keyboards. The search stops by itself after a minute."),
            run: () => this.search(true),
          },
    );
    return out.concat(this.toSettings());
  }

  private toSettings(): Entry[] {
    return [{ key: "settings", label: t("Bluetooth settings…"), hint: t("To forget a device, and for everything else."), run: () => this.openSettings("sound") }];
  }

  private show() {
    if (!this.status) return;
    // Where the highlight was moved to since the list was last shown.
    if (this.showing && this.menu.isOpen && this.shown.length) this.at = this.shown[this.menu.selected]?.key ?? this.at;
    this.pending = false;
    const entries = this.entries();
    this.shown = entries;
    // The highlight stays on what it was on; at first, on the first device,
    // or, with none, on looking for one.
    let selected = entries.findIndex((e) => e.key === this.at);
    if (selected < 0) selected = this.at === "" ? 0 : Math.min(this.menu.selected, entries.length - 1);
    this.menu.open(
      t("Bluetooth"),
      entries.map((e) => ({ label: e.label, hint: e.hint })),
      selected,
      (i) => {
        const e = entries[i];
        this.at = e.key;
        if (e.key === "settings") return void e.run();
        if (this.busy) return this.show(); // one thing at a time
        void e.run();
      },
    );
    this.at = entries[this.menu.selected]?.key ?? "";
    // Opening a list closes the one before it, which says so: mark this one after.
    this.showing = true;
    this.keepLooking();
  }

  /** Does one thing, showing it is being done, then shows what came of it. */
  private async act(busy: string, path: string, body: unknown, done = "") {
    this.busy = busy;
    this.show();
    try {
      const res = await postJSON(path, body);
      if (!res.ok) await sayRefusal(res);
      else {
        this.status = (await res.json()) as BluetoothStatus;
        this.onChange();
        if (done) toast(done, 6000);
      }
    } catch {
      toast(UNREACHABLE, 6000);
    }
    this.busy = "";
    if (this.showing) this.show();
  }

  private async search(on: boolean) {
    this.searched = on;
    await this.act("search", "/api/bluetooth/search", { on });
  }
}

/**
 * Restart and shut down. Things that take the screen away are asked about
 * twice: once to choose, once to be sure.
 */
export function openPowerMenu(menu: Menu) {
  const choices = [
    { action: "restart", label: "Restart PiDash", hint: "The dashboard is back in a few seconds.", sure: "Restart PiDash?", yes: "Yes, restart PiDash" },
    { action: "reboot", label: "Restart the Pi", hint: "Takes about a minute. An app that is open is closed.", sure: "Restart the Pi?", yes: "Yes, restart the Pi" },
    { action: "off", label: "Shut the Pi down", hint: "To start it again, switch its power off and on.", sure: "Shut the Pi down?", yes: "Yes, shut it down" },
  ];
  menu.open("Power", choices, 0, (i) => {
    const c = choices[i];
    // "No" is what is selected: a second OK by habit changes nothing.
    menu.open(c.sure, [{ label: "No, go back" }, { label: c.yes }], 0, async (answer) => {
      if (answer !== 1) return;
      try {
        const res = await postJSON(`/api/power/${c.action}`, {});
        if (!res.ok) return sayRefusal(res, 12000);
        toast(t(c.action === "off" ? "Shutting down…" : "Restarting…"), 30000);
      } catch {
        toast(UNREACHABLE, 6000);
      }
    });
  });
}

// The window: the QR code a phone scans, its link and code for a device without a camera, and the microphones there are.
// It only shows what app/main.ts tells it (`show`), and says what the user asks for (`Actions`).
//
// What a click does is done `soon`, once GTK's own call is over, never inside it: a callback registered inside another one
// (a handler for a new button, say) fails when called later, with "Maximum call stack size exceeded". It is a bug of
// koffi, 3.2.0 to 3.5.1 (2026-12-23): register() keeps the bounds of koffi's own stack as they are then, cut short while a
// callback runs (`sync_memory.stack` in its ffi.cc and call.cc, where 3.1 had the whole one, `stack0`).

import {
  AboutDialog,
  ActionRow,
  AdwApplicationWindow,
  Clamp,
  ComboRow,
  HeaderBar,
  PreferencesGroup,
  Toast,
  ToastOverlay,
  ToolbarView,
} from "@sigmasd/gtk/adw";
import {
  Align,
  type Application,
  Box,
  Button,
  CssProvider,
  Label,
  License,
  ListBox,
  Orientation,
  Picture,
  PolicyType,
  ScrolledWindow,
  SelectionMode,
  StringList,
  StyleContext,
  StyleProviderPriority,
  ToggleButton,
} from "@sigmasd/gtk/gtk4";
import type { Mic } from "../src/mics.ts";
import type { Address } from "../src/network.ts";

/** After GTK's call (see above). */
export const soon = (work: () => void) => void setImmediate(work);

const CSS = `
.qr { background: white; border-radius: 16px; padding: 12px; }
`;

export interface Shown {
  addresses: Address[];
  /** Which of them the QR code is for. */
  selected: number;
  port: number;
  code: string;
  /** The QR code's picture; null without a network. */
  qr: string | null;
}

export interface Actions {
  choose(address: number): void;
  newCode(): void;
  link(): string;
  play(mic: number, on: boolean): void;
  close(): void;
}

export class MainWindow {
  readonly window: AdwApplicationWindow;
  #actions: Actions;
  #toasts = new ToastOverlay();
  #picture = new Picture();
  #qr = new Box(Orientation.VERTICAL, 0);
  #hint = new Label("");
  #address = new ActionRow();
  #code = new ActionRow();
  #connect = new PreferencesGroup();
  #network = new ComboRow();
  #networks = ""; // the names in it
  #mics = new ListBox();

  constructor(app: Application, version: string, icon: string, actions: Actions) {
    this.#actions = actions;
    this.window = new AdwApplicationWindow(app);
    this.window.setTitle("VirtAudio");
    this.window.setDefaultSize(460, 780);
    this.window.onCloseRequest(() => {
      actions.close();
      return false;
    });
    const css = new CssProvider();
    css.loadFromData(CSS);
    StyleContext.addProviderForDisplay(this.window.getDisplay(), css, StyleProviderPriority.APPLICATION);

    const header = new HeaderBar();
    const about = new Button();
    about.setIconName("help-about-symbolic");
    about.setTooltipText("About VirtAudio");
    about.onClick(() => soon(() => this.#about(version, icon)));
    header.packEnd(about);

    this.#picture.setSizeRequest(230, 230);
    this.#qr.addCssClass("qr");
    this.#qr.setHalign(Align.CENTER);
    this.#qr.append(this.#picture);

    const title = new Label("Use your phone as a microphone");
    title.addCssClass("title-2");
    title.setWrap(true);
    this.#hint.setWrap(true);
    this.#hint.addCssClass("dim-label");
    this.#hint.setProperty("justify", 2); // centred

    this.#address.setTitle("Address");
    const copy = new Button();
    copy.setIconName("edit-copy-symbolic");
    copy.setTooltipText("Copy the link");
    copy.addCssClass("flat");
    copy.setValign(Align.CENTER);
    copy.onClick(() =>
      soon(() => {
        this.window.getDisplay().getClipboard().set(actions.link());
        this.#toasts.addToast(new Toast("Link copied: whoever has it can stream to this computer"));
      }),
    );
    this.#address.addSuffix(copy);
    this.#code.setTitle("Code");
    const renew = new Button("New Code");
    renew.setTooltipText("Disconnects every device; they have to scan again");
    renew.setValign(Align.CENTER);
    renew.onClick(() =>
      soon(() => {
        actions.newCode();
        this.#toasts.addToast(new Toast("New code: the devices that had the old one are out"));
      }),
    );
    this.#code.addSuffix(renew);
    this.#network.setTitle("Network");
    this.#network.setSubtitle("The one your phone is on");
    this.#network.onSelectedChanged((i) => {
      if (this.#networks) soon(() => actions.choose(i));
    });
    this.#connect.add(this.#network);
    this.#connect.add(this.#address);
    this.#connect.add(this.#code);
    this.#mics.addCssClass("boxed-list");
    this.#mics.setSelectionMode(SelectionMode.NONE);
    const micsGroup = new PreferencesGroup();
    micsGroup.setTitle("Microphones");
    micsGroup.add(this.#mics);

    const page = new Box(Orientation.VERTICAL, 18);
    for (const side of ["Top", "Bottom", "Start", "End"] as const) page[`setMargin${side}`](18);
    for (const widget of [title, this.#qr, this.#hint, this.#connect, micsGroup]) page.append(widget);
    const clamp = new Clamp();
    clamp.setMaximumSize(480);
    clamp.setChild(page);
    const scroll = new ScrolledWindow();
    scroll.setPolicy(PolicyType.NEVER, PolicyType.AUTOMATIC);
    scroll.setChild(clamp);
    const view = new ToolbarView();
    view.addTopBar(header);
    view.setContent(scroll);
    this.#toasts.setChild(view);
    this.window.setContent(this.#toasts);
    this.showMics([]);
  }

  show({ addresses, selected, port, code, qr }: Shown): void {
    this.#qr.setVisible(qr !== null);
    this.#connect.setVisible(qr !== null);
    if (qr === null) {
      this.#hint.setText("This computer isn't on a network. Connect it to the same Wi-Fi as your phone.");
      return;
    }
    this.#hint.setText(
      "Scan this with your phone's camera, on the same Wi-Fi. The first time, the browser warns that the " +
        "connection isn't private, because this computer made its own certificate: open the details and continue.",
    );
    this.#picture.setFilename(qr);
    this.#address.setSubtitle(`https://${addresses[selected].address}:${port}`);
    this.#code.setSubtitle(code);

    // more than one network: the user knows which one the phone is on
    this.#network.setVisible(addresses.length > 1);
    const names = addresses.map((a) => a.name);
    if (names.join() === this.#networks) return;
    this.#networks = ""; // what follows isn't the user choosing
    this.#network.setModel(new StringList(names));
    this.#network.setSelected(selected);
    this.#networks = names.join();
  }

  showMics(mics: Mic[]): void {
    this.#mics.removeAll();
    for (const mic of mics) {
      const row = new ActionRow();
      row.setTitle(mic.name);
      row.setSubtitle(mic.from);
      const listen = new ToggleButton();
      listen.setIconName("audio-headphones-symbolic");
      listen.setTooltipText("Listen on this computer");
      listen.setValign(Align.CENTER);
      listen.setActive(mic.playing);
      listen.onToggled(() => soon(() => this.#actions.play(mic.number, listen.getActive())));
      row.addSuffix(listen);
      this.#mics.append(row);
    }
    if (!mics.length) {
      const row = new ActionRow();
      row.setTitle("None yet");
      row.setSubtitle("Each phone that streams appears here, and in your other apps' microphones");
      this.#mics.append(row);
    }
  }

  #about(version: string, icon: string): void {
    const about = new AboutDialog();
    about.setApplicationName("VirtAudio");
    about.setApplicationIcon(icon);
    about.setVersion(version);
    about.setDeveloperName("Bedis Nbiba");
    about.setLicenseType(License.MIT_X11);
    about.setWebsite("https://github.com/sigmaSd/virtAudio");
    about.setIssueUrl("https://github.com/sigmaSd/virtAudio/issues");
    about.present(this.window);
  }
}

/**
 * The few WebExtension APIs the extension calls (597au), typed by hand — no
 * third-party type package. Chrome and Firefox both expose them as `chrome.*`
 * with promises in Manifest V3.
 */
declare namespace chrome {
  namespace storage {
    interface StorageArea {
      get(keys: string | string[] | null): Promise<Record<string, unknown>>;
      set(items: Record<string, unknown>): Promise<void>;
      remove(keys: string | string[]): Promise<void>;
    }
    const local: StorageArea;
    const session: StorageArea;
  }
  namespace runtime {
    interface MessageSender { id?: string; url?: string; tab?: { id?: number; url?: string } }
    const id: string;
    function sendMessage<T = unknown>(message: unknown): Promise<T>;
    function getURL(path: string): string;
    const onMessage: {
      addListener(cb: (message: unknown, sender: MessageSender, sendResponse: (response: unknown) => void) => boolean | void): void;
    };
    const onStartup: { addListener(cb: () => void): void };
    const onInstalled: { addListener(cb: () => void): void };
  }
  namespace alarms {
    function create(name: string, info: { periodInMinutes: number }): void;
    const onAlarm: { addListener(cb: (alarm: { name: string }) => void): void };
  }
  namespace action {
    function setBadgeText(details: { text: string }): Promise<void>;
    function setBadgeBackgroundColor(details: { color: string }): Promise<void>;
    function setTitle(details: { title: string }): Promise<void>;
  }
  namespace offscreen {
    function createDocument(params: { url: string; reasons: string[]; justification: string }): Promise<void>;
    function closeDocument(): Promise<void>;
  }
  namespace runtime {
    function getContexts(filter: { contextTypes: string[] }): Promise<{ contextType: string }[]>;
  }
  // 597aw: the window reads the open page's address and fills its login form.
  namespace tabs {
    interface Tab { id?: number; url?: string; active: boolean }
    function query(info: { active?: boolean; currentWindow?: boolean; lastFocusedWindow?: boolean }): Promise<Tab[]>;
    function get(tabId: number): Promise<Tab>;
  }
  namespace scripting {
    function executeScript<A extends unknown[], R>(details: {
      target: { tabId: number; allFrames?: boolean };
      func: (...args: A) => R;
      args: A;
    }): Promise<{ result?: R }[]>;
  }
  // 597ax: the window opened from the fill card, as a small window of its own.
  namespace windows {
    function create(details: { url: string; type: "popup" | "normal"; width?: number; height?: number }): Promise<{ id?: number }>;
    function remove(windowId: number): Promise<void>;
    const onRemoved: { addListener(cb: (windowId: number) => void): void };
  }
  // 597cv: a passkey request holds a port open while the person decides in the window.
  namespace runtime {
    interface Port {
      name: string;
      sender?: MessageSender;
      postMessage(message: unknown): void;
      disconnect(): void;
      onMessage: { addListener(cb: (message: unknown) => void): void };
      onDisconnect: { addListener(cb: () => void): void };
    }
    function connect(info: { name: string }): Port;
    const onConnect: { addListener(cb: (port: Port) => void): void };
  }
}

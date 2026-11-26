// Runs before a Spectra page in the Mac app (page_bridge.rs says why). Requests
// and sockets to the Bridge's own address go through the app; everything else is
// the browser's, untouched.
(function () {
  "use strict";
  if (__ORIGINS__.indexOf(location.origin) < 0) return;
  var HOSTS = ["127.0.0.1:__PORT__", "localhost:__PORT__"];
  var nativeFetch = window.fetch;
  var NativeSocket = window.WebSocket;
  if (!nativeFetch || !NativeSocket) return;

  function invoke(command, args) {
    var tauri = window.__TAURI_INTERNALS__;
    return tauri ? tauri.invoke(command, args) : Promise.reject(new Error("Spectra's app did not answer"));
  }
  function bridgePath(address, scheme) {
    try {
      var url = new URL(address, location.href);
      return url.protocol === scheme && HOSTS.indexOf(url.host) >= 0 ? url.pathname + url.search : null;
    } catch {
      return null;
    }
  }
  function toBase64(bytes) {
    var text = "";
    for (var at = 0; at < bytes.length; at += 0x8000) text += String.fromCharCode.apply(null, bytes.subarray(at, at + 0x8000));
    return btoa(text);
  }
  function fromBase64(text) {
    var binary = atob(text);
    var bytes = new Uint8Array(binary.length);
    for (var at = 0; at < binary.length; at += 1) bytes[at] = binary.charCodeAt(at);
    return bytes;
  }
  function aborted(signal) {
    return signal.reason !== undefined ? signal.reason : new DOMException("The operation was aborted.", "AbortError");
  }

  window.fetch = function (input, init) {
    var address = input instanceof Request ? input.url : String(input);
    var path = bridgePath(address, "http:");
    if (path === null) return nativeFetch.apply(window, arguments);
    var request;
    try {
      // Reads the headers and the body the way fetch itself would.
      request = new Request(input, init);
    } catch (error) {
      return Promise.reject(error);
    }
    var signal = (init && init.signal) || request.signal;
    if (signal && signal.aborted) return Promise.reject(aborted(signal));
    var plain = request.method === "GET" || request.method === "HEAD";
    var answer = (plain ? Promise.resolve(null) : request.arrayBuffer())
      .then(function (body) {
        return invoke("bridge_request", {
          method: request.method,
          path: path,
          headers: Array.from(request.headers.entries()),
          body: body && body.byteLength ? toBase64(new Uint8Array(body)) : null,
        });
      })
      .then(
        function (answered) {
          var empty = answered.status === 204 || answered.status === 205 || answered.status === 304;
          return new Response(empty ? null : fromBase64(answered.body), { status: answered.status, headers: answered.headers });
        },
        function () {
          throw new TypeError("Failed to fetch");
        },
      );
    if (!signal) return answer;
    return new Promise(function (resolve, reject) {
      var stop = function () {
        reject(aborted(signal));
      };
      signal.addEventListener("abort", stop, { once: true });
      answer.then(resolve, reject).finally(function () {
        signal.removeEventListener("abort", stop);
      });
    });
  };

  var nextSocket = 0;
  var page = Math.random().toString(36).slice(2);

  function BridgeSocket(url, path, protocols) {
    var self = Reflect.construct(EventTarget, [], BridgeSocket);
    self.url = url;
    self.protocol = "";
    self.extensions = "";
    self.readyState = 0;
    self.bufferedAmount = 0;
    self.binaryType = "blob";
    self._id = page + "-" + (nextSocket += 1);
    self._waiting = [];
    self._sending = false;
    self._closing = null;
    ["open", "message", "error", "close"].forEach(function (name) {
      var handler = null;
      Object.defineProperty(self, "on" + name, {
        get: function () {
          return handler;
        },
        set: function (next) {
          if (handler) self.removeEventListener(name, handler);
          handler = typeof next === "function" ? next : null;
          if (handler) self.addEventListener(name, handler);
        },
      });
    });
    // Messages carry the order they were sent in: a large one can arrive after a later small one.
    var expected = 0;
    var early = new Map();
    var tauri = window.__TAURI_INTERNALS__;
    var channel = tauri && tauri.transformCallback(function (event) {
      if (event.end) return;
      early.set(event.index, event.message);
      while (early.has(expected)) {
        var message = early.get(expected);
        early.delete(expected);
        expected += 1;
        self._hear(message);
      }
    });
    invoke("bridge_socket_open", { id: self._id, path: path, protocols: protocols, events: "__CHANNEL__:" + channel }).catch(function () {
      self._end(1006, "", true);
    });
    return self;
  }
  BridgeSocket.prototype = Object.create(EventTarget.prototype, {
    constructor: { value: BridgeSocket },
    CONNECTING: { value: 0 },
    OPEN: { value: 1 },
    CLOSING: { value: 2 },
    CLOSED: { value: 3 },
  });
  BridgeSocket.prototype._hear = function (event) {
    if (event.kind === "open") {
      if (this.readyState !== 0) return;
      this.readyState = 1;
      this.protocol = event.protocol;
      this.dispatchEvent(new Event("open"));
    } else if (event.kind === "closed") {
      this._end(event.code, event.reason, event.code === 1006);
    } else if (this.readyState === 1) {
      var data = event.data;
      if (event.kind === "binary") {
        var bytes = fromBase64(data);
        data = this.binaryType === "arraybuffer" ? bytes.buffer : new Blob([bytes]);
      }
      this.dispatchEvent(new MessageEvent("message", { data: data, origin: "ws://" + HOSTS[0] }));
    }
  };
  BridgeSocket.prototype._end = function (code, reason, failed) {
    if (this.readyState === 3) return;
    this.readyState = 3;
    this._waiting = [];
    if (failed) this.dispatchEvent(new Event("error"));
    this.dispatchEvent(new CloseEvent("close", { code: code, reason: reason, wasClean: !failed }));
  };
  BridgeSocket.prototype.send = function (data) {
    if (this.readyState === 0) throw new DOMException("Still in CONNECTING state.", "InvalidStateError");
    if (this.readyState !== 1) return;
    if (data instanceof Blob) {
      // Holds its place in the order while it is read.
      this._waiting.push(data.arrayBuffer().then(function (buffer) {
        return { kind: "binary", data: toBase64(new Uint8Array(buffer)) };
      }));
    } else if (typeof data === "string") this._waiting.push({ kind: "text", data: data });
    else {
      var bytes = data instanceof ArrayBuffer ? new Uint8Array(data) : new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
      this._waiting.push({ kind: "binary", data: toBase64(bytes) });
    }
    if (!this._sending) {
      this._sending = true;
      Promise.resolve().then(() => {
        this._drain();
      });
    }
  };
  /** One delivery at a time, so frames reach the Bridge in the order they were sent. */
  BridgeSocket.prototype._drain = function () {
    var frames = this._waiting;
    this._waiting = [];
    if (!frames.length || this.readyState === 3) {
      this._sending = false;
      if (this._closing && this.readyState !== 3) {
        var closing = this._closing;
        this._closing = null;
        invoke("bridge_socket_close", { id: this._id, code: closing.code, reason: closing.reason }).catch(function () {});
      }
      return;
    }
    Promise.all(frames)
      .then((ready) => {
        return invoke("bridge_socket_send", { id: this._id, frames: ready });
      })
      .catch(function () {})
      .then(() => {
        this._drain();
      });
  };
  BridgeSocket.prototype.close = function (code, reason) {
    if (this.readyState >= 2) return;
    this.readyState = 2;
    this._closing = { code: code === undefined ? 1000 : code, reason: reason === undefined ? "" : String(reason) };
    if (!this._sending) this._drain();
  };

  window.WebSocket = new Proxy(NativeSocket, {
    construct: function (target, args) {
      var path = bridgePath(String(args[0]), "ws:");
      if (path === null) return Reflect.construct(target, args);
      var protocols = args[1] === undefined ? [] : [].concat(args[1]);
      return BridgeSocket(String(args[0]), path, protocols);
    },
  });
})();

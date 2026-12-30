const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { test } = require("node:test");
const vm = require("node:vm");

const pluginPath = new URL("../vc-narrator.js", `file://${__filename}`);
const originalSource = readFileSync(pluginPath, "utf8");

const NAMES = {
   1: ["Me", "Me Display", "Me Nick"],
   2: ["Ada", "Ada Lovelace", "Ace"],
   3: ["Grace", "Grace Hopper", "Amazing Grace"],
   4: ["Alan", "Alan Turing", "Alan"],
   5: ["Edsger", "Edsger Dijkstra", "Edsger"],
};

function unpad(id) {
   return String(id).split(":").pop().replace(/^0+(?=\d)/, "");
}

async function harness() {
   const listeners = new Map();
   const calls = [];
   const toasts = [];
   const copied = [];
   const commands = [];
   const logs = [];
   let settingsSchema;
   let accountSwitch;
   let unload;

   const phoenix = {
      settings: {
         define(schema) {
            settingsSchema = schema;
            const values = {};
            for (const [key, spec] of Object.entries(schema)) {
               if ("default" in spec) values[key] = spec.default;
            }
            return values;
         },
      },
      gateway: {},
      on(signal, listener) {
         listeners.set(signal, listener);
      },
      stores: {
         async sql(query, ...args) {
            if (query.includes("FROM users")) {
               const name = NAMES[unpad(args[0])];
               return name ? [{ username: name[0], global_name: name[1] }] : [];
            }
            if (query.includes("FROM members")) {
               const name = NAMES[unpad(args[0])];
               return name ? [{ nick: name[2] }] : [];
            }
            if (query.includes("FROM channels")) {
               const id = unpad(args[0]);
               if (id === "200") return [{ name: "Stage", type: 13, guild_id: "9" }];
               if (id === "300") return [{ name: "Other", type: 2, guild_id: "9" }];
               return [{ name: "Lounge", type: 2, guild_id: "9" }];
            }
            throw new Error(`Unexpected SQL: ${query}`);
         },
      },
      native: {
         async load(url, hash) {
            calls.push({ method: "load", url, hash });
            return 7;
         },
         call(id, method, arg) {
            calls.push({ id, method, arg });
            if (method === "voices") return "Microsoft Test Voice\nMicrosoft Another Voice";
            return "queued";
         },
      },
      ui: {
         toast(text) { toasts.push(text); },
         copy(text) { copied.push(text); },
      },
      commands: {
         register(command) { commands.push(command); },
      },
      here() { return { userId: "1" }; },
      sleep() { return Promise.resolve(); },
      log: {
         debug(...args) { logs.push(["debug", ...args]); },
         info(...args) { logs.push(["info", ...args]); },
         warn(...args) { logs.push(["warn", ...args]); },
         error(...args) { logs.push(["error", ...args]); },
      },
      onAccountSwitch(handler) { accountSwitch = handler; },
      onUnload(handler) { unload = handler; },
   };

   for (const name of [
      "ready", "readySupplemental", "guildCreate", "callCreate",
      "voiceStateUpdate", "voiceStateUpdateBatch", "channelCreate",
      "channelUpdate", "userUpdate",
   ]) {
      const signal = { name };
      phoenix.gateway[name] = signal;
   }

   const testApi = `
globalThis.__test = {
   settings,
   clean,
   formatTemplate,
   speak,
   get nativeLibrary() { return nativeLibrary; },
   get currentChannel() { return currentChannel; },
   get mySessionId() { return mySessionId; },
   async flush() {
      for (let index = 0; index < 4; index += 1) await Promise.resolve();
      await eventQueue;
      for (let index = 0; index < 4; index += 1) await Promise.resolve();
      await eventQueue;
   },
};`;
   const source = originalSource.replace(
      /const SPEECH_URL = "[^"]+";/,
      'const SPEECH_URL = "https://test.invalid/vc-narrator-speech.dll";',
   ) + testApi;
   const context = vm.createContext({ phoenix });
   vm.runInContext(source, context, { filename: "vc-narrator.js" });
   const api = context.__test;
   await api.flush();

   function emit(name, payload) {
      const signal = phoenix.gateway[name];
      const listener = listeners.get(signal);
      assert.ok(listener, `No listener for ${name}`);
      listener(payload);
   }

   function voice(userId, channelId, extra = {}) {
      const id = String(userId);
      const name = NAMES[id] || [`User ${id}`, `User ${id}`, `User ${id}`];
      return {
         user_id: id,
         guild_id: "9",
         channel_id: channelId === null ? null : String(channelId),
         session_id: id === "1" ? "mine" : `session-${id}`,
         self_mute: false,
         self_deaf: false,
         self_stream: false,
         self_video: false,
         member: {
            nick: name[2],
            user: { id, username: name[0], global_name: name[1] },
         },
         ...extra,
      };
   }

   function spoken() {
      return calls.filter(call => call.method === "speak")
         .map(call => call.arg.split("\n").slice(3).join("\n"));
   }

   function clearSpeech() {
      for (let index = calls.length - 1; index >= 0; index -= 1) {
         if (calls[index].method === "speak") calls.splice(index, 1);
      }
   }

   return {
      api, phoenix, emit, voice, spoken, clearSpeech, calls, toasts, copied,
      commands, settingsSchema, logs,
      switchAccount: id => accountSwitch(id),
      unload: () => unload(),
   };
}

test("numeric settings avoid native sliders and retain defaults", async () => {
   const { settingsSchema } = await harness();
   for (const [key, value] of Object.entries({ volume: 100, rate: 100, maxLines: 3 })) {
      const field = settingsSchema[key];
      assert.equal(field.type, "number");
      assert.equal(field.default, value);
      assert.ok(!("min" in field || "max" in field || "step" in field));
   }
});

test("loads the helper and announces your join", async () => {
   const app = await harness();
   assert.equal(app.api.nativeLibrary, 7);
   assert.equal(app.calls[0].method, "load");
   assert.match(app.calls[0].hash, /^[a-f0-9]{64}$/);
   app.emit("voiceStateUpdate", app.voice(1, 100));
   await app.api.flush();
   assert.deepEqual(app.spoken(), ["You joined Lounge"]);
   assert.equal(app.commands[0].name, "narrator-test");
});

test("announces other joins and leaves, retaining the leaver's name", async () => {
   const app = await harness();
   app.emit("voiceStateUpdate", app.voice(1, 100));
   await app.api.flush();
   app.clearSpeech();

   app.emit("voiceStateUpdate", app.voice(2, 100));
   await app.api.flush();
   app.emit("voiceStateUpdate", app.voice(2, null, { member: undefined }));
   await app.api.flush();
   assert.deepEqual(app.spoken(), ["Ada joined", "Ada left"]);
});

test("announces only your mute/deafen changes and keeps them nameless", async () => {
   const app = await harness();
   app.emit("voiceStateUpdate", app.voice(1, 100));
   app.emit("voiceStateUpdate", app.voice(2, 100));
   await app.api.flush();
   app.clearSpeech();

   app.emit("voiceStateUpdate", app.voice(1, 100, { self_mute: true }));
   await app.api.flush();
   app.emit("voiceStateUpdate", app.voice(1, 100, { self_mute: true, self_deaf: true }));
   await app.api.flush();
   app.emit("voiceStateUpdate", app.voice(2, 100, { self_mute: true }));
   await app.api.flush();
   assert.deepEqual(app.spoken(), [" muted", " deafened"]);
});

test("supports stream/camera settings and self-event filtering", async () => {
   const app = await harness();
   app.emit("voiceStateUpdate", app.voice(1, 100));
   await app.api.flush();
   app.clearSpeech();

   app.emit("voiceStateUpdate", app.voice(1, 100, { self_stream: true }));
   await app.api.flush();
   assert.deepEqual(app.spoken(), []);

   app.api.settings.narrateSelf = true;
   app.api.settings.cameraMessage = "{{USER}} enabled camera";
   app.emit("voiceStateUpdate", app.voice(1, 100, { self_stream: true, self_video: true }));
   await app.api.flush();
   assert.deepEqual(app.spoken(), [" enabled camera"]);

   app.emit("voiceStateUpdate", app.voice(2, 100));
   await app.api.flush();
   app.clearSpeech();
   app.emit("voiceStateUpdate", app.voice(2, 100, { self_stream: true }));
   await app.api.flush();
   assert.deepEqual(app.spoken(), ["Ada started streaming"]);
});

test("announces channel moves and ignores unrelated channels", async () => {
   const app = await harness();
   app.emit("voiceStateUpdate", app.voice(1, 100));
   await app.api.flush();
   app.clearSpeech();

   app.emit("voiceStateUpdate", app.voice(2, 300));
   await app.api.flush();
   assert.deepEqual(app.spoken(), []);

   app.emit("voiceStateUpdate", app.voice(1, 300));
   await app.api.flush();
   app.emit("voiceStateUpdate", app.voice(2, 300));
   app.emit("voiceStateUpdate", app.voice(3, 300));
   await app.api.flush();
   assert.deepEqual(app.spoken(), [" moved to Other", "Grace joined"]);
});

test("collapses a large burst into a join count", async () => {
   const app = await harness();
   app.emit("voiceStateUpdate", app.voice(1, 100));
   await app.api.flush();
   app.clearSpeech();

   for (const id of [2, 3, 4, 5]) app.emit("voiceStateUpdate", app.voice(id, 100));
   await app.api.flush();
   assert.deepEqual(app.spoken(), ["4 people joined"]);
});

test("READY seeds an existing call without replaying joins", async () => {
   const app = await harness();
   app.emit("ready", {
      user: { id: "1", username: "Me", global_name: "Me Display" },
      session_id: "mine",
      guilds: [{
         id: "9",
         channels: [{ id: "100", name: "Lounge", type: 2, guild_id: "9" }],
         voice_states: [app.voice(1, 100), app.voice(2, 100)],
      }],
   });
   await app.api.flush();
   assert.deepEqual(app.spoken(), []);
   assert.equal(app.api.currentChannel, "100");

   app.emit("voiceStateUpdate", app.voice(3, 100));
   app.emit("voiceStateUpdate", app.voice(2, 100, { self_stream: true }));
   await app.api.flush();
   assert.deepEqual(app.spoken(), ["Grace joined", "Ada started streaming"]);
});

test("expands all placeholders and cleans Unicode names", async () => {
   const app = await harness();
   const profile = { username: "Åda 阿 🎉", displayName: "Display 🎉", nickname: "Nick 🎉" };
   assert.equal(
      app.api.formatTemplate("{{USER}}|{{DISPLAY_NAME}}|{{NICKNAME}}|{{CHANNEL}}", profile, "Lounge 🎉"),
      "Åda 阿|Display|Nick|Lounge",
   );
   app.api.settings.latinOnly = true;
   assert.equal(
      app.api.formatTemplate("{user}:{channel}", profile, "Lounge 🎉"),
      "Åda:Lounge",
   );
});

test("ignores narration in stage channels", async () => {
   const app = await harness();
   app.emit("voiceStateUpdate", app.voice(1, 200));
   app.emit("voiceStateUpdate", app.voice(2, 200));
   await app.api.flush();
   assert.deepEqual(app.spoken(), []);
});

test("ignores voice states from another of your sessions", async () => {
   const app = await harness();
   app.emit("voiceStateUpdate", app.voice(1, 100));
   await app.api.flush();
   app.clearSpeech();

   app.emit("voiceStateUpdate", app.voice(1, null, { session_id: "another-device" }));
   await app.api.flush();
   assert.equal(app.api.currentChannel, "100");
   assert.deepEqual(app.spoken(), []);

   app.emit("voiceStateUpdate", app.voice(2, 100));
   await app.api.flush();
   assert.deepEqual(app.spoken(), ["Ada joined"]);
});

test("passes rate, volume, voice and UTF-8 text to the native helper", async () => {
   const app = await harness();
   app.api.settings.rate = 150;
   app.api.settings.volume = 40;
   app.api.settings.voice = "Microsoft Test Voice";
   assert.equal(app.api.speak("Ada 🎉"), true);
   const call = app.calls.find(call => call.method === "speak");
   assert.equal(call.id, 7);
   assert.equal(call.arg, "150\n40\nMicrosoft Test Voice\nAda 🎉");
});

test("out-of-range numeric fields stay within speech helper limits", async () => {
   const app = await harness();
   app.api.settings.rate = 999;
   app.api.settings.volume = -20;
   app.api.speak("Test");
   assert.equal(app.calls.find(c => c.method === "speak").arg, "200\n0\n\nTest");
});

test("copies the installed Windows voice names", async () => {
   const app = await harness();
   app.settingsSchema.copyVoices.onPress();
   assert.deepEqual(app.copied, ["Microsoft Test Voice\nMicrosoft Another Voice"]);
   assert.match(app.toasts[0], /Copied 2 Windows voice names/);
});

// @description Announces voice-channel activity with Windows text-to-speech
// @version 1.0.0
// @author Ven, 6gah; Sunbird port
// @platform windows-x86_64
// @permissions gateway native

// The helper is pinned to the v1.0.0 release asset. Update both values after rebuilding it.
const SPEECH_URL = "https://github.com/Shanlayz/vc-narrator-sunbird/releases/download/v1.0.0/vc-narrator-speech.dll";
const SPEECH_SHA256 = "7b728344199626a85bd38c4894a76cbbc50fd9a3c82e4a35820db750c3102ad5";

const SAMPLE_LABELS = {
   join: "Join",
   leave: "Leave",
   move: "Move",
   youJoin: "You join",
   mute: "Mute",
   unmute: "Unmute",
   deafen: "Deafen",
   undeafen: "Undeafen",
   stream: "Stream",
   camera: "Camera",
};

const MESSAGE_SETTINGS = {
   join: "joinMessage",
   leave: "leaveMessage",
   move: "moveMessage",
   youJoin: "youJoinMessage",
   mute: "muteMessage",
   unmute: "unmuteMessage",
   deafen: "deafenMessage",
   undeafen: "undeafenMessage",
   stream: "streamMessage",
   camera: "cameraMessage",
};

const schema = {
   placeholders: {
      type: "notice",
      title: "Message placeholders",
      description: "{{USER}}, {{DISPLAY_NAME}}, {{NICKNAME}} and {{CHANNEL}} are replaced before speaking. Leave a message empty to disable it.",
   },
   voice: {
      type: "text",
      title: "Windows voice",
      description: "Exact voice name, or empty for the Windows default. Use the copy button below to see installed names.",
      default: "",
   },
   volume: {
      type: "slider",
      title: "Narrator volume",
      min: 0,
      max: 100,
      step: 1,
      default: 100,
   },
   rate: {
      type: "slider",
      title: "Narrator speed (percent)",
      min: 50,
      max: 200,
      step: 1,
      default: 100,
   },
   test: {
      type: "button",
      title: "Test narrator",
      onPress() {
         void playSample("join");
      },
   },
   copyVoices: {
      type: "button",
      title: "Copy installed voice names",
      onPress() {
         copyVoiceNames();
      },
   },
};

for (const [kind, label] of Object.entries(SAMPLE_LABELS)) {
   schema[`sample_${kind}`] = {
      type: "button",
      title: `Example: ${label}`,
      onPress() {
         void playSample(kind);
      },
   };
}

Object.assign(schema, {
   sayOwnName: {
      type: "switch",
      title: "Say own name",
      default: false,
   },
   latinOnly: {
      type: "switch",
      title: "Latin only",
      description: "Strip non-Latin characters from names before speaking them",
      default: false,
   },
   joinMessage: { type: "text", title: "Join message", default: "{{USER}} joined" },
   leaveMessage: { type: "text", title: "Leave message", default: "{{USER}} left" },
   moveMessage: {
      type: "text",
      title: "Move message",
      description: "Used when you switch voice channels",
      default: "{{USER}} moved to {{CHANNEL}}",
   },
   youJoinMessage: {
      type: "text",
      title: "Your join message",
      default: "You joined {{CHANNEL}}",
   },
   muteMessage: {
      type: "text",
      title: "Mute message (yourself only)",
      default: "{{USER}} muted",
   },
   unmuteMessage: {
      type: "text",
      title: "Unmute message (yourself only)",
      default: "{{USER}} unmuted",
   },
   deafenMessage: {
      type: "text",
      title: "Deafen message (yourself only)",
      default: "{{USER}} deafened",
   },
   undeafenMessage: {
      type: "text",
      title: "Undeafen message (yourself only)",
      default: "{{USER}} undeafened",
   },
   streamMessage: {
      type: "text",
      title: "Stream message",
      default: "{{USER}} started streaming",
   },
   cameraMessage: {
      type: "text",
      title: "Camera message",
      description: "Empty by default, matching the supplied port",
      default: "",
   },
   narrateSelf: {
      type: "switch",
      title: "Narrate your camera and streams",
      description: "Your mutes and deafens are always announced",
      default: false,
   },
   unknownName: {
      type: "text",
      title: "Name for an unknown user",
      default: "Someone",
   },
   maxLines: {
      type: "slider",
      title: "Most individual lines at once",
      description: "Larger bursts are collapsed into a count",
      min: 1,
      max: 20,
      step: 1,
      default: 3,
   },
});

const settings = phoenix.settings.define(schema);
const users = new Map();
const memberNicks = new Map();
const channels = new Map();
const voiceStates = new Map();
const blankProfile = { username: "", displayName: "", nickname: "" };

let participants = new Map();
let currentChannel = null;
let currentGuild = null;
let myUserId = null;
let mySessionId = null;
let nativeLibrary = null;
let nativeFailed = false;
let unloaded = false;
let pendingStates = [];
let drainScheduled = false;
let eventQueue = Promise.resolve();

function errorText(error) {
   return error instanceof Error ? error.message : String(error);
}

function clamp(value, minimum, maximum, fallback) {
   const number = Number(value);
   return Number.isFinite(number)
      ? Math.min(maximum, Math.max(minimum, number))
      : fallback;
}

function snowflake(id) {
   return String(id).padStart(20, "0");
}

function cacheUser(user) {
   if (!user || typeof user.id !== "string") return;
   const previous = users.get(user.id);
   const username = typeof user.username === "string" && user.username
      ? user.username
      : previous?.username || "";
   const displayName = typeof user.global_name === "string" && user.global_name
      ? user.global_name
      : username || previous?.displayName || "";
   users.set(user.id, { username, displayName });
}

function cacheChannel(channel, inheritedGuild = null) {
   if (!channel || typeof channel.id !== "string") return;
   const previous = channels.get(channel.id);
   const type = Number(channel.type);
   channels.set(channel.id, {
      name: typeof channel.name === "string" && channel.name
         ? channel.name
         : previous?.name || "",
      type: Number.isFinite(type) ? type : previous?.type || 0,
      guildId: typeof channel.guild_id === "string"
         ? channel.guild_id
         : inheritedGuild || previous?.guildId || null,
   });
}

function nickKey(guildId, userId) {
   return `${guildId || ""}:${userId}`;
}

function voiceKey(state) {
   return `${state.guildId || ""}:${state.userId}`;
}

function normaliseState(raw) {
   if (!raw || typeof raw.user_id !== "string") return null;
   return {
      userId: raw.user_id,
      guildId: typeof raw.guild_id === "string" ? raw.guild_id : null,
      channelId: typeof raw.channel_id === "string" ? raw.channel_id : null,
      sessionId: typeof raw.session_id === "string" ? raw.session_id : null,
      muted: raw.mute === true || raw.self_mute === true,
      deafened: raw.deaf === true || raw.self_deaf === true,
      streaming: raw.self_stream === true,
      video: raw.self_video === true,
      member: raw.member && typeof raw.member === "object" ? raw.member : null,
      user: raw.user && typeof raw.user === "object" ? raw.user : null,
   };
}

function cacheStateIdentity(state) {
   cacheUser(state.member?.user || state.user);
   if (state.guildId && typeof state.member?.nick === "string") {
      memberNicks.set(nickKey(state.guildId, state.userId), state.member.nick);
   }
}

function collectVoiceStates(value, inheritedGuild, output) {
   if (Array.isArray(value)) {
      for (const item of value) collectVoiceStates(item, inheritedGuild, output);
      return;
   }
   if (!value || typeof value !== "object") return;

   const guildId = typeof value.guild_id === "string"
      ? value.guild_id
      : inheritedGuild;
   if (typeof value.user_id === "string" && "channel_id" in value) {
      output.push(Object.assign({}, value, { guild_id: guildId }));
   }

   for (const key of ["voice_states", "updated_voice_states"]) {
      if (value[key]) collectVoiceStates(value[key], guildId, output);
   }
   if (Array.isArray(value.guilds)) {
      for (const guild of value.guilds) {
         const id = typeof guild?.id === "string" ? guild.id : guildId;
         collectVoiceStates(guild, id, output);
      }
   }
}

function cacheSnapshot(payload) {
   cacheUser(payload?.user);
   if (Array.isArray(payload?.users)) {
      for (const user of payload.users) cacheUser(user);
   }
   if (Array.isArray(payload?.private_channels)) {
      for (const channel of payload.private_channels) cacheChannel(channel);
   }
   if (Array.isArray(payload?.channels)) {
      for (const channel of payload.channels) cacheChannel(channel, payload.guild_id || payload.id);
   }
   if (Array.isArray(payload?.guilds)) {
      for (const guild of payload.guilds) {
         if (Array.isArray(guild?.channels)) {
            for (const channel of guild.channels) cacheChannel(channel, guild.id);
         }
      }
   }
}

function rebuildParticipants() {
   participants = new Map();
   if (!currentChannel) return;
   for (const state of voiceStates.values()) {
      if (state.channelId === currentChannel) participants.set(state.userId, state);
   }
}

function ingestSnapshot(payload, reset) {
   if (reset) {
      voiceStates.clear();
      participants.clear();
      memberNicks.clear();
      currentChannel = null;
      currentGuild = null;
      mySessionId = typeof payload?.session_id === "string" ? payload.session_id : null;
      if (typeof payload?.user?.id === "string") myUserId = payload.user.id;
   }

   cacheSnapshot(payload);
   const rawStates = [];
   collectVoiceStates(payload, null, rawStates);
   const states = [];
   for (const raw of rawStates) {
      const state = normaliseState(raw);
      if (!state) continue;
      const isMe = state.userId === myUserId;
      if (isMe && mySessionId && state.sessionId && state.sessionId !== mySessionId) continue;
      cacheStateIdentity(state);
      states.push(state);
      if (state.channelId) voiceStates.set(voiceKey(state), state);
      else voiceStates.delete(voiceKey(state));
   }

   if (!currentChannel || reset) {
      const own = states.find(state =>
         state.userId === myUserId
         && state.channelId
         && (!mySessionId || !state.sessionId || state.sessionId === mySessionId));
      currentChannel = own?.channelId || null;
      currentGuild = own?.guildId || null;
   }
   rebuildParticipants();
}

async function resolveProfile(userId, state) {
   if (state) cacheStateIdentity(state);
   let base = users.get(userId);
   if (!base) {
      try {
         const rows = await phoenix.stores.sql(
            "SELECT json_extract(CAST(v AS TEXT), '$.username') AS username, "
            + "json_extract(CAST(v AS TEXT), '$.global_name') AS global_name "
            + "FROM users WHERE k = ? LIMIT 1",
            snowflake(userId),
         );
         if (rows[0]) {
            cacheUser({
               id: userId,
               username: rows[0].username,
               global_name: rows[0].global_name,
            });
            base = users.get(userId);
         }
      } catch (error) {
         phoenix.log.debug(`VC Narrator user lookup: ${errorText(error)}`);
      }
   }

   const guildId = state?.guildId || currentGuild;
   const key = nickKey(guildId, userId);
   let nick = memberNicks.get(key);
   if (nick === undefined && guildId) {
      try {
         const rows = await phoenix.stores.sql(
            "SELECT json_extract(CAST(v AS TEXT), '$.nick') AS nick "
            + "FROM members WHERE k = ? LIMIT 1",
            `${snowflake(guildId)}:${snowflake(userId)}`,
         );
         if (rows[0] && typeof rows[0].nick === "string") {
            nick = rows[0].nick;
            memberNicks.set(key, nick);
         }
      } catch (error) {
         phoenix.log.debug(`VC Narrator nickname lookup: ${errorText(error)}`);
      }
   }

   const username = base?.username || settings.unknownName || "Someone";
   const displayName = base?.displayName || username;
   return {
      username,
      displayName,
      nickname: nick || displayName,
   };
}

async function resolveChannel(channelId, guildId) {
   if (!channelId) return { name: "channel", type: 0, guildId };
   const cached = channels.get(channelId);
   if (cached) return cached;
   try {
      const rows = await phoenix.stores.sql(
         "SELECT json_extract(CAST(v AS TEXT), '$.name') AS name, "
         + "json_extract(CAST(v AS TEXT), '$.type') AS type, "
         + "json_extract(CAST(v AS TEXT), '$.guild_id') AS guild_id "
         + "FROM channels WHERE k = ? OR k LIKE ? LIMIT 1",
         snowflake(channelId),
         `%:${snowflake(channelId)}`,
      );
      if (rows[0]) {
         cacheChannel({
            id: channelId,
            name: rows[0].name,
            type: rows[0].type,
            guild_id: rows[0].guild_id,
         }, guildId);
      }
   } catch (error) {
      phoenix.log.debug(`VC Narrator channel lookup: ${errorText(error)}`);
   }
   return channels.get(channelId) || { name: "channel", type: 0, guildId };
}

function clean(value) {
   const text = String(value || "");
   const normalised = typeof text.normalize === "function" ? text.normalize("NFKC") : text;
   const unwanted = settings.latinOnly
      ? /[^\p{Script=Latin}\p{Number}\p{Punctuation}\s]/gu
      : /[^\p{Letter}\p{Number}\p{Punctuation}\s]/gu;
   return normalised.replace(unwanted, "").replace(/_{2,}/g, "_").trim();
}

function replaceAll(text, token, replacement) {
   return text.split(token).join(replacement);
}

function formatTemplate(template, profile, channelName) {
   const unknown = settings.unknownName || "Someone";
   const sayable = (value, fallback) => {
      const result = clean(value);
      return result || (value && fallback ? unknown : "");
   };
   const user = sayable(profile.username, true);
   const displayName = sayable(profile.displayName, true);
   const nickname = sayable(profile.nickname, true);
   const channel = clean(channelName) || "channel";
   let line = String(template || "");
   for (const [token, value] of [
      ["{{USER}}", user],
      ["{{DISPLAY_NAME}}", displayName],
      ["{{NICKNAME}}", nickname],
      ["{{CHANNEL}}", channel],
      ["{user}", user],
      ["{channel}", channel],
   ]) {
      line = replaceAll(line, token, value);
   }
   return line;
}

function speak(text) {
   if (!text || !text.trim() || unloaded || nativeLibrary === null) return false;
   const rate = Math.round(clamp(settings.rate, 50, 200, 100));
   const volume = Math.round(clamp(settings.volume, 0, 100, 100));
   const voice = String(settings.voice || "").trim().replace(/[\r\n]+/g, " ");
   try {
      const result = phoenix.native.call(
         nativeLibrary,
         "speak",
         `${rate}\n${volume}\n${voice}\n${text}`,
      );
      if (result !== "queued") throw new Error(result || "the speech helper did not answer");
      return true;
   } catch (error) {
      phoenix.log.error(`VC Narrator speech: ${errorText(error)}`);
      return false;
   }
}

function speechStatus() {
   if (nativeLibrary !== null) return null;
   if (nativeFailed) return "The Windows speech helper is not loaded. Check the plugin console and its HTTPS URL/hash settings.";
   return "The Windows speech helper is still loading.";
}

async function playSample(kind) {
   const status = speechStatus();
   if (status) {
      phoenix.ui.toast(status);
      return;
   }
   try {
      const profile = myUserId
         ? await resolveProfile(myUserId, null)
         : { username: "you", displayName: "you", nickname: "you" };
      const line = formatTemplate(settings[MESSAGE_SETTINGS[kind]], profile, "general");
      if (line.trim()) speak(line);
   } catch (error) {
      phoenix.log.error(`VC Narrator example: ${errorText(error)}`);
   }
}

function copyVoiceNames() {
   const status = speechStatus();
   if (status) {
      phoenix.ui.toast(status);
      return;
   }
   try {
      const names = phoenix.native.call(nativeLibrary, "voices", "");
      if (!names || names.startsWith("error:")) throw new Error(names || "no voices found");
      phoenix.ui.copy(names);
      const count = names.split("\n").filter(Boolean).length;
      phoenix.ui.toast(`Copied ${count} Windows voice name${count === 1 ? "" : "s"}. Paste one into the Voice setting.`);
   } catch (error) {
      phoenix.log.error(`VC Narrator voices: ${errorText(error)}`);
      phoenix.ui.toast(`Could not list Windows voices: ${errorText(error)}`);
   }
}

function makeChange(kind, state, channelId = state.channelId) {
   return {
      kind,
      userId: state.userId,
      guildId: state.guildId,
      channelId,
      identity: state,
   };
}

function participantChanges(before, after, own, output) {
   if (own) {
      if (before.deafened !== after.deafened) {
         output.push(makeChange(after.deafened ? "deafen" : "undeafen", after));
      } else if (before.muted !== after.muted) {
         output.push(makeChange(after.muted ? "mute" : "unmute", after));
      }
   }
   if (!before.streaming && after.streaming) output.push(makeChange("stream", after));
   if (!before.video && after.video) output.push(makeChange("camera", after));
}

function applyVoiceState(raw, output) {
   const state = normaliseState(raw);
   if (!state) return;
   const isMe = state.userId === myUserId;
   if (isMe && mySessionId && state.sessionId && state.sessionId !== mySessionId) return;
   if (isMe && !mySessionId && state.sessionId) mySessionId = state.sessionId;
   cacheStateIdentity(state);

   const key = voiceKey(state);
   const previous = voiceStates.get(key) || participants.get(state.userId) || null;
   if (state.channelId) voiceStates.set(key, state);
   else voiceStates.delete(key);

   if (isMe) {
      if (state.channelId !== currentChannel) {
         const oldChannel = currentChannel;
         currentChannel = state.channelId;
         currentGuild = state.guildId;
         rebuildParticipants();
         if (state.channelId) {
            output.push(makeChange(oldChannel ? "move" : "youJoin", state));
         }
         return;
      }
      if (currentChannel && previous) participantChanges(previous, state, true, output);
      if (currentChannel) participants.set(state.userId, state);
      return;
   }

   if (!currentChannel) return;
   const wasHere = previous?.channelId === currentChannel;
   const isHere = state.channelId === currentChannel;
   if (isHere && !wasHere) {
      output.push(makeChange("join", state));
   } else if (!isHere && wasHere) {
      output.push(makeChange("leave", previous || state, currentChannel));
   } else if (isHere && previous) {
      participantChanges(previous, state, false, output);
   }

   if (isHere) participants.set(state.userId, state);
   else participants.delete(state.userId);
}

async function narrate(changes) {
   const visible = changes.filter(change =>
      settings.narrateSelf
      || change.userId !== myUserId
      || (change.kind !== "stream" && change.kind !== "camera"));
   if (!visible.length || unloaded) return;

   const maximum = Math.round(clamp(settings.maxLines, 1, 20, 3));
   if (visible.length > maximum) {
      const first = visible[0];
      const channel = await resolveChannel(first.channelId, first.guildId);
      if (channel.type === 13) return;
      const joined = visible.filter(change => change.kind === "join").length;
      const left = visible.filter(change => change.kind === "leave").length;
      let line;
      if (joined && left) line = `${joined} people joined and ${left} left`;
      else if (joined) line = `${joined} people joined`;
      else if (left) line = `${left} people left`;
      else line = `${visible.length} changes in the call`;
      speak(line);
      return;
   }

   for (const change of visible) {
      const channel = await resolveChannel(change.channelId, change.guildId);
      if (channel.type === 13 || unloaded) continue;
      const template = settings[MESSAGE_SETTINGS[change.kind]];
      if (!template || !template.trim()) continue;
      const own = change.userId === myUserId;
      const nameless = ["mute", "unmute", "deafen", "undeafen"].includes(change.kind);
      const profile = own && (!settings.sayOwnName || nameless)
         ? blankProfile
         : await resolveProfile(change.userId, change.identity);
      speak(formatTemplate(template, profile, channel.name));
   }
}

async function processVoiceBatch(rawStates) {
   if (!myUserId) {
      try {
         myUserId = phoenix.here?.()?.userId || null;
      } catch (_) {
         // READY will supply the account id if the store is not available yet.
      }
   }
   const changes = [];
   for (const raw of rawStates) applyVoiceState(raw, changes);
   await narrate(changes);
}

function queueEvent(work) {
   eventQueue = eventQueue.then(work).catch(error => {
      if (!unloaded) phoenix.log.error(`VC Narrator event: ${errorText(error)}`);
   });
}

function queueStates(payload) {
   const states = [];
   collectVoiceStates(payload, null, states);
   if (!states.length) return;
   pendingStates.push(...states);
   if (drainScheduled) return;
   drainScheduled = true;
   queueEvent(async () => {
      await phoenix.sleep(30);
      const batch = pendingStates;
      pendingStates = [];
      drainScheduled = false;
      await processVoiceBatch(batch);
   });
}

function subscribe(name, handler, required = false) {
   const point = phoenix.gateway[name];
   if (!point) {
      if (required) phoenix.log.error(`VC Narrator: this Discord build has no ${name} event`);
      return;
   }
   try {
      phoenix.on(point, payload => {
         if (unloaded) return;
         try {
            handler(payload);
         } catch (error) {
            phoenix.log.error(`VC Narrator ${name}: ${errorText(error)}`);
         }
      });
   } catch (error) {
      phoenix.log.error(`VC Narrator could not subscribe to ${name}: ${errorText(error)}`);
   }
}

async function initialiseSpeech() {
   if (!phoenix.native) {
      nativeFailed = true;
      phoenix.log.error("VC Narrator: allow the native-code permission, then reload the plugin");
      return;
   }
   if (SPEECH_URL.includes("YOUR_ACCOUNT") || SPEECH_URL.includes("YOUR_REPOSITORY")) {
      nativeFailed = true;
      phoenix.log.warn("VC Narrator: set SPEECH_URL to your hosted speech DLL, then reload the plugin");
      return;
   }
   try {
      const id = await phoenix.native.load(SPEECH_URL, SPEECH_SHA256);
      if (unloaded) return;
      nativeLibrary = id;
      phoenix.log.info("VC Narrator: Windows speech helper loaded");
   } catch (error) {
      nativeFailed = true;
      phoenix.log.error(`VC Narrator could not load the speech helper: ${errorText(error)}`);
      phoenix.ui.toast("VC Narrator could not load its Windows speech helper. See the plugin console.");
   }
}

subscribe("ready", payload => queueEvent(() => ingestSnapshot(payload, true)));
subscribe("readySupplemental", payload => queueEvent(() => ingestSnapshot(payload, false)));
subscribe("guildCreate", payload => queueEvent(() => ingestSnapshot(payload, false)));
subscribe("callCreate", payload => queueEvent(() => ingestSnapshot(payload, false)));
subscribe("voiceStateUpdate", queueStates, true);
subscribe("voiceStateUpdateBatch", queueStates);
subscribe("channelCreate", cacheChannel);
subscribe("channelUpdate", cacheChannel);
subscribe("userUpdate", cacheUser);

phoenix.onAccountSwitch(userId => {
   myUserId = userId;
   mySessionId = null;
   currentChannel = null;
   currentGuild = null;
   participants.clear();
   voiceStates.clear();
   users.clear();
   memberNicks.clear();
   pendingStates = [];
});

phoenix.commands.register({
   name: "narrator-test",
   description: "Say a test line in the narrator voice",
   execute() {
      void playSample("join");
   },
});

phoenix.onUnload(() => {
   unloaded = true;
   nativeLibrary = null;
   pendingStates = [];
});

void initialiseSpeech();

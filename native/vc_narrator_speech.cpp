// Windows x86-64 speech helper for the Sunbird VC Narrator JavaScript plugin.
// Speaks with SAPI on one worker thread. It has no network or Discord session access.

#ifndef UNICODE
#define UNICODE
#endif
#ifndef _UNICODE
#define _UNICODE
#endif

#include <algorithm>
#include <condition_variable>
#include <cstdint>
#include <cstdlib>
#include <cwchar>
#include <deque>
#include <mutex>
#include <string>
#include <thread>
#include <vector>

#include <windows.h>
#include <sapi.h>
#include <sphelper.h>

namespace {

using Reply = void(__cdecl*)(void* slot, const std::uint8_t* bytes, std::size_t len);
using Log = void(__cdecl*)(std::uintptr_t context, std::uint32_t level,
   const std::uint8_t* text, std::size_t len);

// Sunbird's API is append-only. The helper uses only this stable prefix.
struct ApiPrefix {
   std::uint32_t version;
   std::uintptr_t context;
   Log log;
};

struct Request {
   long rate;
   unsigned short volume;
   std::wstring voice;
   std::wstring text;
};

std::mutex mutex;
std::condition_variable wake;
std::deque<Request> requests;
std::thread worker;
bool stopping = false;
std::uintptr_t logContext = 0;
Log logFunction = nullptr;

void log(std::uint32_t level, const char* text) {
   const Log function = logFunction;
   if (function) {
      function(logContext, level, reinterpret_cast<const std::uint8_t*>(text),
         std::char_traits<char>::length(text));
   }
}

void answer(Reply reply, void* slot, const std::string& text) {
   if (reply) {
      reply(slot, reinterpret_cast<const std::uint8_t*>(text.data()), text.size());
   }
}

void answer(Reply reply, void* slot, const char* text) {
   if (reply) {
      reply(slot, reinterpret_cast<const std::uint8_t*>(text),
         std::char_traits<char>::length(text));
   }
}

struct Apartment {
   HRESULT status;
   bool uninitialise;

   Apartment() : status(CoInitializeEx(nullptr, COINIT_APARTMENTTHREADED)),
      uninitialise(SUCCEEDED(status)) {
      // A host thread may already belong to another apartment. Its COM is usable.
      if (status == RPC_E_CHANGED_MODE) status = S_OK;
   }

   ~Apartment() {
      if (uninitialise) CoUninitialize();
   }

   bool ready() const {
      return SUCCEEDED(status);
   }
};

bool utf8Wide(const std::string& input, std::wstring& output) {
   output.clear();
   if (input.empty()) return true;
   if (input.size() > static_cast<std::size_t>(INT_MAX)) return false;
   const int length = MultiByteToWideChar(CP_UTF8, MB_ERR_INVALID_CHARS, input.data(),
      static_cast<int>(input.size()), nullptr, 0);
   if (length <= 0) return false;
   output.resize(static_cast<std::size_t>(length));
   return MultiByteToWideChar(CP_UTF8, MB_ERR_INVALID_CHARS, input.data(),
      static_cast<int>(input.size()), output.data(), length) == length;
}

bool wideUtf8(const std::wstring& input, std::string& output) {
   output.clear();
   if (input.empty()) return true;
   if (input.size() > static_cast<std::size_t>(INT_MAX)) return false;
   const int length = WideCharToMultiByte(CP_UTF8, 0, input.data(),
      static_cast<int>(input.size()), nullptr, 0, nullptr, nullptr);
   if (length <= 0) return false;
   output.resize(static_cast<std::size_t>(length));
   return WideCharToMultiByte(CP_UTF8, 0, input.data(), static_cast<int>(input.size()),
      output.data(), length, nullptr, nullptr) == length;
}

HRESULT findVoice(const std::wstring& wanted, ISpObjectToken** found) {
   *found = nullptr;
   IEnumSpObjectTokens* enumeration = nullptr;
   const HRESULT enumerated = SpEnumTokens(SPCAT_VOICES, nullptr, nullptr, &enumeration);
   if (FAILED(enumerated)) return enumerated;

   HRESULT result = HRESULT_FROM_WIN32(ERROR_NOT_FOUND);
   ISpObjectToken* token = nullptr;
   while (enumeration->Next(1, &token, nullptr) == S_OK) {
      WCHAR* description = nullptr;
      if (SUCCEEDED(SpGetDescription(token, &description))) {
         const bool matches = _wcsicmp(description, wanted.c_str()) == 0;
         CoTaskMemFree(description);
         if (matches) {
            *found = token;
            result = S_OK;
            break;
         }
      }
      token->Release();
      token = nullptr;
   }
   enumeration->Release();
   return result;
}

HRESULT voiceNames(std::vector<std::wstring>& names) {
   names.clear();
   IEnumSpObjectTokens* enumeration = nullptr;
   const HRESULT enumerated = SpEnumTokens(SPCAT_VOICES, nullptr, nullptr, &enumeration);
   if (FAILED(enumerated)) return enumerated;

   ISpObjectToken* token = nullptr;
   while (enumeration->Next(1, &token, nullptr) == S_OK) {
      WCHAR* description = nullptr;
      if (SUCCEEDED(SpGetDescription(token, &description))) {
         if (*description) names.emplace_back(description);
         CoTaskMemFree(description);
      }
      token->Release();
      token = nullptr;
   }
   enumeration->Release();
   std::sort(names.begin(), names.end(), [](const std::wstring& left, const std::wstring& right) {
      return _wcsicmp(left.c_str(), right.c_str()) < 0;
   });
   return S_OK;
}

HRESULT checkSapi() {
   Apartment apartment;
   if (!apartment.ready()) return apartment.status;
   ISpVoice* voice = nullptr;
   const HRESULT created = CoCreateInstance(CLSID_SpVoice, nullptr, CLSCTX_ALL,
      IID_ISpVoice, reinterpret_cast<void**>(&voice));
   if (SUCCEEDED(created)) voice->Release();
   return created;
}

HRESULT speak(const Request& request) {
   ISpVoice* voice = nullptr;
   HRESULT status = CoCreateInstance(CLSID_SpVoice, nullptr, CLSCTX_ALL,
      IID_ISpVoice, reinterpret_cast<void**>(&voice));
   if (FAILED(status)) return status;

   if (!request.voice.empty()) {
      ISpObjectToken* token = nullptr;
      if (SUCCEEDED(findVoice(request.voice, &token))) {
         status = voice->SetVoice(token);
         token->Release();
      } else {
         log(1, "VC Narrator voice not found; using the Windows default");
      }
   }
   if (SUCCEEDED(status)) status = voice->SetRate(request.rate);
   if (SUCCEEDED(status)) status = voice->SetVolume(request.volume);
   if (SUCCEEDED(status)) {
      status = voice->Speak(request.text.c_str(), SPF_IS_NOT_XML, nullptr);
   }
   voice->Release();
   return status;
}

void workerMain() {
   Apartment apartment;
   if (!apartment.ready()) {
      log(0, "VC Narrator could not initialise COM for SAPI");
      return;
   }

   for (;;) {
      Request request{};
      {
         std::unique_lock<std::mutex> lock(mutex);
         wake.wait(lock, [] { return stopping || !requests.empty(); });
         if (stopping) break;
         request = std::move(requests.front());
         requests.pop_front();
      }
      if (FAILED(speak(request))) log(0, "VC Narrator SAPI could not speak a line");
   }
}

void stopWorker() {
   {
      std::lock_guard<std::mutex> lock(mutex);
      if (!worker.joinable()) return;
      stopping = true;
      requests.clear();
   }
   wake.notify_all();
   worker.join();
   {
      std::lock_guard<std::mutex> lock(mutex);
      stopping = false;
   }
}

bool number(const std::string& text, long minimum, long maximum, long& value) {
   if (text.empty()) return false;
   char* end = nullptr;
   const long parsed = std::strtol(text.c_str(), &end, 10);
   if (!end || *end || parsed < minimum || parsed > maximum) return false;
   value = parsed;
   return true;
}

bool parseRequest(const std::uint8_t* bytes, std::size_t length, Request& request) {
   if (!bytes || length == 0 || length > 65536) return false;
   const std::string input(reinterpret_cast<const char*>(bytes), length);
   const std::size_t first = input.find('\n');
   const std::size_t second = first == std::string::npos ? first : input.find('\n', first + 1);
   const std::size_t third = second == std::string::npos ? second : input.find('\n', second + 1);
   if (third == std::string::npos) return false;

   long percent = 0;
   long volume = 0;
   if (!number(input.substr(0, first), 50, 200, percent)
      || !number(input.substr(first + 1, second - first - 1), 0, 100, volume)) {
      return false;
   }
   request.rate = static_cast<long>((percent - 100) / 10.0
      + ((percent >= 100) ? 0.5 : -0.5));
   request.volume = static_cast<unsigned short>(volume);
   const std::string voice = input.substr(second + 1, third - second - 1);
   const std::string text = input.substr(third + 1);
   if (voice.size() > 2048 || text.empty() || text.find('\0') != std::string::npos) return false;
   return utf8Wide(voice, request.voice) && utf8Wide(text, request.text);
}

} // namespace

extern "C" {

__declspec(dllexport) int __cdecl sunbird_native_init(const ApiPrefix* api) {
   stopWorker();
   if (!api || api->version != 1) return 1;
   logContext = api->context;
   logFunction = api->log;
   if (FAILED(checkSapi())) {
      logFunction = nullptr;
      return 2;
   }

   try {
      std::lock_guard<std::mutex> lock(mutex);
      stopping = false;
      requests.clear();
      worker = std::thread(workerMain);
   } catch (...) {
      logFunction = nullptr;
      return 3;
   }
   return 0;
}

__declspec(dllexport) void __cdecl sunbird_native_unload() {
   stopWorker();
   logFunction = nullptr;
   logContext = 0;
}

__declspec(dllexport) void __cdecl speak(const std::uint8_t* bytes, std::size_t length,
   Reply reply, void* slot) {
   Request request{};
   if (!parseRequest(bytes, length, request)) {
      answer(reply, slot, "error: invalid speech request");
      return;
   }
   {
      std::lock_guard<std::mutex> lock(mutex);
      if (!worker.joinable() || stopping) {
         answer(reply, slot, "error: speech worker is not running");
         return;
      }
      if (requests.size() >= 64) {
         answer(reply, slot, "error: speech queue is full");
         return;
      }
      requests.push_back(std::move(request));
   }
   wake.notify_one();
   answer(reply, slot, "queued");
}

__declspec(dllexport) void __cdecl voices(const std::uint8_t*, std::size_t,
   Reply reply, void* slot) {
   Apartment apartment;
   if (!apartment.ready()) {
      answer(reply, slot, "error: COM is unavailable");
      return;
   }
   std::vector<std::wstring> names;
   if (FAILED(voiceNames(names)) || names.empty()) {
      answer(reply, slot, "error: no Windows voices found");
      return;
   }

   std::string output;
   for (const std::wstring& name : names) {
      std::string utf8;
      if (!wideUtf8(name, utf8)) {
         answer(reply, slot, "error: a voice name is not valid Unicode");
         return;
      }
      if (!output.empty()) output.push_back('\n');
      output += utf8;
   }
   answer(reply, slot, output);
}

} // extern "C"

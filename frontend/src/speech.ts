// Dictation with the browser's speech recognition (Chrome and Edge).
// Note: the browser sends the audio to its own speech service (Google or Microsoft).

type Recognition = {
  lang: string; continuous: boolean; interimResults: boolean;
  onresult: (e: { resultIndex: number; results: { isFinal: boolean; 0: { transcript: string } }[] }) => void;
  onend: () => void; onerror: (e: { error: string }) => void; start: () => void; stop: () => void;
};

export function speechSupported(): boolean {
  return "webkitSpeechRecognition" in window || "SpeechRecognition" in window;
}

/** A microphone button that writes what you say into the text box. */
export function micButton(target: HTMLTextAreaElement, button: HTMLButtonElement, langSelect: HTMLSelectElement): void {
  if (!speechSupported()) {
    button.disabled = true;
    button.title = "Dictation needs Chrome or Edge";
    return;
  }
  const w = window as unknown as Record<string, new () => Recognition>;
  let rec: Recognition | null = null;
  button.addEventListener("click", () => {
    if (rec) {
      rec.stop();
      return;
    }
    rec = new (w.SpeechRecognition ?? w.webkitSpeechRecognition)();
    rec.lang = langSelect.value;
    rec.continuous = true;
    rec.interimResults = false;
    rec.onresult = (e) => {
      for (let i = e.resultIndex; i < e.results.length; i++)
        if (e.results[i].isFinal) target.value += (target.value ? " " : "") + e.results[i][0].transcript.trim();
    };
    rec.onerror = (e) => (button.title = `Dictation stopped: ${e.error}`);
    rec.onend = () => {
      rec = null;
      button.classList.remove("recording");
      button.textContent = "🎤 Dictate";
    };
    rec.start();
    button.classList.add("recording");
    button.textContent = "■ Stop";
  });
}

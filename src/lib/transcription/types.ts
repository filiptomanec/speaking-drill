export type TranscriptWord = {
  word: string;
  /** seconds from the start of the recording */
  start: number;
  end: number;
  confidence: number;
  punctuated_word?: string;
};

export type Transcript = {
  text: string;
  words: TranscriptWord[];
  durationSec: number | null;
  provider: string;
};

export interface Transcriber {
  transcribe(audio: ArrayBuffer, contentType: string): Promise<Transcript>;
}

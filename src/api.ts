import { invoke } from "@tauri-apps/api/core";

export type Source = {
  format: "wavPcm16" | "mp3";
  rate: number;
  channels: number;
  saturated: number;
  gapless: boolean | null;
};
export type Info = { id: number; name: string; frames: number; trimmed: boolean; available: boolean; source: Source };
export type State = {
  id: number;
  run: number;
  frame: number;
  estimated: boolean;
  phase: "playing" | "stopped" | "ended" | "error";
  underruns: number;
  message: string | null;
};

export interface Api {
  open_audio(): Promise<Info | null>;
  get_volume(id: number): Promise<ArrayBuffer>;
  get_left(id: number): Promise<ArrayBuffer>;
  play(id: number): Promise<State>;
  stop(id: number, run: number): Promise<State>;
  status(id: number, run: number): Promise<State>;
}

export const api: Api = {
  open_audio: () => invoke<Info | null>("open_audio"),
  get_volume: (id) => invoke<ArrayBuffer>("get_volume", { id }),
  get_left: (id) => invoke<ArrayBuffer>("get_left", { id }),
  play: (id) => invoke<State>("play", { id }),
  stop: (id, run) => invoke<State>("stop", { id, run }),
  status: (id, run) => invoke<State>("status", { id, run }),
};

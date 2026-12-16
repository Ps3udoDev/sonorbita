import { invoke } from "@tauri-apps/api/core";

export type Info = { id: number; name: string; frames: number; trimmed: boolean; available: boolean };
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
  open_wav(): Promise<Info | null>;
  get_volume(id: number): Promise<ArrayBuffer>;
  get_left(id: number): Promise<ArrayBuffer>;
  play(id: number): Promise<State>;
  stop(id: number, run: number): Promise<State>;
  status(id: number, run: number): Promise<State>;
}

export const api: Api = {
  open_wav: () => invoke<Info | null>("open_wav"),
  get_volume: (id) => invoke<ArrayBuffer>("get_volume", { id }),
  get_left: (id) => invoke<ArrayBuffer>("get_left", { id }),
  play: (id) => invoke<State>("play", { id }),
  stop: (id, run) => invoke<State>("stop", { id, run }),
  status: (id, run) => invoke<State>("status", { id, run }),
};

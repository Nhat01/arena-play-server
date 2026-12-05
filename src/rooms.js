import { randomInt } from 'node:crypto';
import { Room, cleanName } from './room.js';
import { clamp } from './games/util.js';

const fail = (error) => ({ ok: false, error });
// Ma phong thong nhat 6 chu so: de doc, de nhap tren dien thoai va khop voi UI.
const CODE_ALPHABET = '0123456789';
export const CODE_LENGTH = 6;
const CODE_RE = /^\d{6}$/;

/** Ma phong khong phan biet hoa thuong, bo khoang trang va dau gach ngang. */
export const normalizeCode = (s) => String(s ?? '').toUpperCase().replace(/[\s-]/g, '');

export function generateCode(len = CODE_LENGTH) {
  let out = '';
  for (let i = 0; i < len; i++) out += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)];
  return out;
}

/** Quan ly nhieu phong, moi phong 1 ma. */
export class RoomManager {
  constructor({ config, store = null, makeNet, now = Date.now, onChange = () => {} }) {
    this.config = config;
    this.store = store;
    this.makeNet = makeNet;
    this.now = now;
    this.onChange = onChange;
    this.rooms = new Map(); // code -> Room
  }

  buildRoom(code, name, maxPlayers) {
    return new Room({
      net: this.makeNet(code),
      config: { ...this.config, maxPlayers },
      store: this.store,
      now: this.now,
      code,
      name,
    });
  }

  /** Khoi phuc cac phong dang mo tu DB sau khi server khoi dong lai. */
  async init() {
    if (!this.store) return;
    for (const { code, data } of await this.store.loadRoomSnapshots()) {
      try {
        const room = this.buildRoom(code, data.name ?? '', data.maxPlayers ?? this.config.maxPlayers);
        if (room.restore(data)) {
          room.start();
          this.rooms.set(code, room);
        }
      } catch (e) {
        console.error(`[rooms] khong khoi phuc duoc phong ${code}:`, e);
      }
    }
    if (this.rooms.size) console.log(`[rooms] Da khoi phuc ${this.rooms.size} phong.`);
  }

  get(code) {
    return code ? this.rooms.get(normalizeCode(code)) : undefined;
  }

  /** Tao phong. code de trong => tu sinh. */
  create({ name, code, maxPlayers } = {}) {
    if (this.rooms.size >= this.config.maxRooms) return fail('too_many_rooms');
    let c;
    if (code !== undefined && code !== null && String(code).trim() !== '') {
      c = normalizeCode(code);
      if (!CODE_RE.test(c)) return fail('invalid_code');
      if (this.rooms.has(c)) return fail('code_taken');
    } else {
      do c = generateCode();
      while (this.rooms.has(c));
    }
    const max = clamp(Math.floor(Number(maxPlayers)) || this.config.maxPlayers, 2, this.config.maxPlayers);
    const room = this.buildRoom(c, cleanName(name, 60) || `Phòng ${c}`, max);
    room.start();
    this.rooms.set(c, room);
    room.saveSnapshot();
    room.log(`Tao phong ${c}`);
    this.onChange();
    return { ok: true, code: c, room };
  }

  async close(code) {
    const room = this.get(code);
    if (!room) return fail('room_not_found');
    this.rooms.delete(room.code);
    await room.close();
    this.onChange();
    return { ok: true };
  }

  list() {
    return [...this.rooms.values()].map((r) => ({
      code: r.code,
      name: r.name,
      phase: r.phase,
      roundIndex: r.roundIndex,
      totalRounds: r.rounds.length,
      players: r.players.size,
      connected: [...r.players.values()].filter((p) => p.connected).length,
      maxPlayers: r.cfg.maxPlayers,
      locked: r.locked,
      createdAt: r.createdAt,
    }));
  }

  async destroy() {
    for (const r of this.rooms.values()) {
      r.destroy();
      await r.saveSnapshot();
    }
  }
}

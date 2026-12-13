import { BadRequestException } from '@nestjs/common';

/** The slides a screen can rotate through or pin (SPEC-022) */
export const SLIDE_TYPES = [
  'live',
  'results',
  'h2h',
  'nowNext',
  'volunteers',
  'schedule',
  'startingSoon',
] as const;
export type SlideType = (typeof SLIDE_TYPES)[number];

/** Today's TV slides; the others are new and start switched off */
const DEFAULT_ON: SlideType[] = ['live', 'results', 'h2h'];

export const MIN_SLIDE_SECONDS = 5;
export const MAX_SLIDE_SECONDS = 300;
export const DEFAULT_SLIDE_SECONDS = 15;
const MAX_TEXT = 200;

export interface RotationSlide {
  type: SlideType;
  enabled: boolean;
  seconds: number;
  /** Results only: the first page of the ranking, never the others */
  topOnly?: boolean;
}

export type PinnedSlide =
  | { type: 'live' }
  | { type: 'results'; roundId: string; topOnly?: boolean }
  | { type: 'h2h'; roundId: string }
  | { type: 'nowNext' | 'volunteers' | 'schedule' | 'startingSoon' };

/** What a screen shows when no announcement is up */
export type Program =
  | { kind: 'rotation'; slides: RotationSlide[] }
  | { kind: 'pinned'; slide: PinnedSlide }
  | { kind: 'message'; text: string; subtitle: string | null }
  | { kind: 'blank' };

/** Today's TV: its slides in turn, 15 seconds each */
export const defaultProgram = (): Program => ({
  kind: 'rotation',
  slides: SLIDE_TYPES.map((type) => ({
    type,
    enabled: DEFAULT_ON.includes(type),
    seconds: DEFAULT_SLIDE_SECONDS,
  })),
});

const ROUND_ID = /^\w+-r\d+$/;

const fail = (message: string): never => {
  throw new BadRequestException(message);
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const text = (value: unknown, field: string) => {
  if (typeof value !== 'string' || value.trim() === '') {
    return fail(`The ${field} can't be empty`);
  }
  if (value.length > MAX_TEXT) {
    return fail(`The ${field} can be at most ${MAX_TEXT} characters`);
  }
  return value.trim();
};

const roundId = (value: unknown) =>
  typeof value === 'string' && ROUND_ID.test(value)
    ? value
    : fail('Pick a round to pin');

const slideType = (value: unknown): SlideType =>
  SLIDE_TYPES.includes(value as SlideType)
    ? (value as SlideType)
    : fail('Unknown slide');

/** Top only is kept on a results slide that has it, and nowhere else */
const topOnly = (
  type: SlideType,
  slide: Record<string, unknown> | undefined,
) => (type === 'results' && slide?.topOnly === true ? { topOnly: true } : {});

const pinnedSlide = (value: unknown): PinnedSlide => {
  if (!isRecord(value)) return fail('Pick a slide to pin');
  const type = slideType(value.type);
  if (type === 'h2h') return { type, roundId: roundId(value.roundId) };
  if (type === 'results') {
    return { type, roundId: roundId(value.roundId), ...topOnly(type, value) };
  }
  return { type };
};

/**
 * Whatever the panel sent, as a program a screen can show. Slides missing
 * from a rotation are added switched off, so every screen knows them all.
 */
export const parseProgram = (input: unknown): Program => {
  if (!isRecord(input)) return fail('Pick what the screen shows');
  switch (input.kind) {
    case 'rotation': {
      if (!Array.isArray(input.slides)) return fail('Pick the slides');
      const slides = SLIDE_TYPES.map((type) => {
        const slide = (input.slides as unknown[]).find(
          (s) => isRecord(s) && s.type === type,
        ) as Record<string, unknown> | undefined;
        const seconds = Number(slide?.seconds ?? DEFAULT_SLIDE_SECONDS);
        if (
          !Number.isInteger(seconds) ||
          seconds < MIN_SLIDE_SECONDS ||
          seconds > MAX_SLIDE_SECONDS
        ) {
          fail(
            `A slide stays up between ${MIN_SLIDE_SECONDS} and ${MAX_SLIDE_SECONDS} seconds`,
          );
        }
        return {
          type,
          enabled: slide?.enabled === true,
          seconds,
          ...topOnly(type, slide),
        };
      });
      if (!slides.some((slide) => slide.enabled)) {
        return fail('Switch on at least one slide');
      }
      return { kind: 'rotation', slides };
    }
    case 'pinned':
      return { kind: 'pinned', slide: pinnedSlide(input.slide) };
    case 'message':
      return {
        kind: 'message',
        text: text(input.text, 'message'),
        subtitle:
          typeof input.subtitle === 'string' && input.subtitle.trim() !== ''
            ? text(input.subtitle, 'subtitle')
            : null,
      };
    case 'blank':
      return { kind: 'blank' };
    default:
      return fail('Pick what the screen shows');
  }
};

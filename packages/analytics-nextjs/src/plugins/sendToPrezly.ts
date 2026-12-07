import type { Context, Plugin, SegmentEvent } from '@segment/analytics-next';

import { getApiUrl } from '../lib/getApiUrl';
import type { PrezlyMeta } from '../types';
import { version } from '../version';

const ENDPOINTS_BY_TYPE: Record<SegmentEvent['type'], string | null> = {
    alias: '/track/a',
    group: '/track/g',
    identify: '/track/i',
    page: '/track/p',
    track: '/track/t',
    screen: null,
};

export function sendPrezlyBeacon(event: SegmentEvent & { prezly?: PrezlyMeta }): void {
    const endpoint = ENDPOINTS_BY_TYPE[event.type];
    const newsroomUuid = event.prezly?.newsroom;

    if (!endpoint || !newsroomUuid) {
        return;
    }

    const payload = {
        ...event,
        writeKey: newsroomUuid,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], {
        type: 'application/json',
    });

    navigator.sendBeacon(`${getApiUrl()}${endpoint}`, blob);
}

export function sendEventToPrezlyPlugin(): Plugin {
    async function apply(ctx: Context) {
        const shouldSendToPrezly = ctx.event.integrations?.Prezly !== false;
        const newsroomUuid = 'prezly' in ctx.event && (ctx.event.prezly as PrezlyMeta).newsroom;

        if (shouldSendToPrezly && newsroomUuid) {
            sendPrezlyBeacon(ctx.event as SegmentEvent & { prezly?: PrezlyMeta });
        }

        return ctx;
    }

    return {
        name: 'Send events to Prezly Analytics',
        type: 'destination',
        version,

        isLoaded: () => true,
        load: () => Promise.resolve(),

        alias: apply,
        group: apply,
        identify: apply,
        page: apply,
        track: apply,
    };
}

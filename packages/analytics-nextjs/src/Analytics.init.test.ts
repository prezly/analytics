import { Analytics } from './Analytics';
import * as getApiUrlModule from './lib/getApiUrl';
import { ConsentCategory, TrackingPolicy } from './types';
import type { Consent } from './types';

const NEWSROOM = '41e3a351-4808-4e13-9ea5-6970a6221538';

async function initWith(trackingPolicy: TrackingPolicy, consent?: Consent) {
    const analytics = new Analytics();

    await analytics.init({
        trackingPolicy,
        segment: false,
        plausible: false,
        consent,
    });

    return analytics;
}

it('starts the Prezly beacon before a cookie banner calls back', async () => {
    const policies = [TrackingPolicy.DEFAULT, TrackingPolicy.NORMAL, TrackingPolicy.DISABLED];

    for (const trackingPolicy of policies) {
        const analytics = await initWith(trackingPolicy);

        expect(analytics.consent).toEqual({
            categories: [ConsentCategory.NECESSARY],
        });
    }
});

it('does not start the beacon for policies that require an analytics cookie', async () => {
    const policies = [TrackingPolicy.STRICT, TrackingPolicy.CONSENT_TO_IDENTIFY];

    for (const trackingPolicy of policies) {
        const analytics = await initWith(trackingPolicy);

        expect(analytics.consent).toBeUndefined();
    }
});

it('keeps consent that was already passed in', async () => {
    const consent = {
        categories: [ConsentCategory.NECESSARY, ConsentCategory.FIRST_PARTY_ANALYTICS],
    };
    const analytics = await initWith(TrackingPolicy.DEFAULT, consent);

    expect(analytics.consent).toEqual(consent);
});

it('still grants every category for lenient', async () => {
    const analytics = await initWith(TrackingPolicy.LENIENT);

    expect(analytics.consent).toEqual({
        categories: [
            ConsentCategory.NECESSARY,
            ConsentCategory.FIRST_PARTY_ANALYTICS,
            ConsentCategory.THIRD_PARTY_COOKIES,
        ],
    });
});

function prezlyBeaconCalls(sendBeacon: jest.SpyInstance) {
    return sendBeacon.mock.calls.filter(([url]) => String(url).includes('/track/p'));
}

async function initLive(trackingPolicy: TrackingPolicy) {
    const analytics = new Analytics();

    await analytics.init({
        trackingPolicy,
        meta: { newsroom: NEWSROOM },
        plausible: false,
        segment: {
            settings: {
                writeKey: '',
            },
        },
    });

    return analytics;
}

it.each([TrackingPolicy.DEFAULT, TrackingPolicy.NORMAL])(
    'sends one page beacon for %s, and a later consent change does not send another',
    async (trackingPolicy) => {
        jest.spyOn(getApiUrlModule, 'getApiUrl').mockReturnValue('https://a.prezly.test');
        global.navigator.sendBeacon = jest.fn();
        const sendBeacon = jest.spyOn(global.navigator, 'sendBeacon');

        const analytics = await initLive(trackingPolicy);

        await analytics.page();
        analytics.setConsent({
            categories: [ConsentCategory.NECESSARY, ConsentCategory.FIRST_PARTY_ANALYTICS],
        });
        await new Promise((resolve) => {
            setTimeout(resolve, 50);
        });

        expect(prezlyBeaconCalls(sendBeacon)).toHaveLength(1);
        expect(prezlyBeaconCalls(sendBeacon)[0][0]).toBe('https://a.prezly.test/track/p');
    },
);

it('sends no page beacon for strict before the analytics cookie is accepted', async () => {
    jest.spyOn(getApiUrlModule, 'getApiUrl').mockReturnValue('https://a.prezly.test');
    global.navigator.sendBeacon = jest.fn();
    const sendBeacon = jest.spyOn(global.navigator, 'sendBeacon');

    const analytics = await initLive(TrackingPolicy.STRICT);

    await Promise.race([
        analytics.page(),
        new Promise((resolve) => {
            setTimeout(resolve, 300);
        }),
    ]);

    expect(prezlyBeaconCalls(sendBeacon)).toHaveLength(0);
});

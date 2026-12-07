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
    const policies = [TrackingPolicy.DEFAULT, TrackingPolicy.NORMAL];

    for (const trackingPolicy of policies) {
        const analytics = await initWith(trackingPolicy);

        expect(analytics.consent).toEqual({
            categories: [ConsentCategory.NECESSARY],
        });
    }
});

it('does not start the beacon for policies that require an analytics cookie', async () => {
    const policies = [
        TrackingPolicy.STRICT,
        TrackingPolicy.CONSENT_TO_IDENTIFY,
        TrackingPolicy.DISABLED,
    ];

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

function readBlob(blob: Blob): Promise<string> {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(reader.error);
        reader.readAsText(blob);
    });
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
        await new Promise((resolve) => {
            setTimeout(resolve, 50);
        });
        const pageSpy = jest.spyOn(analytics.segment!, 'page');

        await analytics.page();
        analytics.setConsent({
            categories: [ConsentCategory.NECESSARY, ConsentCategory.FIRST_PARTY_ANALYTICS],
        });
        await new Promise((resolve) => {
            setTimeout(resolve, 50);
        });

        expect(prezlyBeaconCalls(sendBeacon)).toHaveLength(1);
        expect(prezlyBeaconCalls(sendBeacon)[0][0]).toBe('https://a.prezly.test/track/p');
        const queuedOptions = pageSpy.mock.calls[0][3] as { integrations?: { Prezly?: boolean } };
        expect(queuedOptions.integrations?.Prezly).toBe(false);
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

it('does not store a Segment anonymous id before consent', async () => {
    jest.spyOn(getApiUrlModule, 'getApiUrl').mockReturnValue('https://a.prezly.test');
    global.navigator.sendBeacon = jest.fn();
    window.localStorage.clear();
    document.cookie = 'ajs_anonymous_id=; expires=Thu, 01 Jan 1970 00:00:00 GMT';

    const analytics = await initLive(TrackingPolicy.NORMAL);

    await analytics.page();

    expect(window.localStorage.getItem('ajs_anonymous_id')).toBeNull();
    expect(document.cookie).not.toContain('ajs_anonymous_id');
});

it('starts Segment with the Segment.io destination when third-party consent arrives', async () => {
    const { AnalyticsBrowser } = await import('@segment/analytics-next');
    const loadSpy = jest
        .spyOn(AnalyticsBrowser.prototype, 'load')
        .mockResolvedValue([undefined, undefined] as never);

    const analytics = new Analytics();

    await analytics.init({
        trackingPolicy: TrackingPolicy.NORMAL,
        meta: { newsroom: NEWSROOM },
        plausible: false,
        segment: {
            settings: {
                writeKey: 'wk_test',
            },
        },
    });

    expect(loadSpy).not.toHaveBeenCalled();

    analytics.setConsent({
        categories: [ConsentCategory.NECESSARY, ConsentCategory.THIRD_PARTY_COOKIES],
    });
    await new Promise((resolve) => {
        setTimeout(resolve, 50);
    });

    expect(loadSpy).toHaveBeenCalledTimes(1);
    const options = loadSpy.mock.calls[0][1] as { integrations?: { 'Segment.io'?: boolean } };
    expect(options.integrations?.['Segment.io']).toBe(true);
});

it('sends a consented page through Segment', async () => {
    const { AnalyticsBrowser } = await import('@segment/analytics-next');
    const loadSpy = jest.spyOn(AnalyticsBrowser.prototype, 'load');
    jest.spyOn(getApiUrlModule, 'getApiUrl').mockReturnValue('https://a.prezly.test');
    global.navigator.sendBeacon = jest.fn();
    const sendBeacon = jest.spyOn(global.navigator, 'sendBeacon');
    let beaconAfterLoad = false;
    sendBeacon.mockImplementation(() => {
        beaconAfterLoad = loadSpy.mock.calls.length > 0;
        return true;
    });

    const analytics = new Analytics();
    await analytics.init({
        trackingPolicy: TrackingPolicy.LENIENT,
        meta: { newsroom: NEWSROOM },
        plausible: false,
        segment: {
            settings: {
                writeKey: '',
            },
        },
    });

    await analytics.page();

    expect(loadSpy).toHaveBeenCalled();
    expect(prezlyBeaconCalls(sendBeacon)).toHaveLength(1);
    expect(beaconAfterLoad).toBe(true);
});

it('loads Segment on first-party consent so a queued page can leave', async () => {
    const { AnalyticsBrowser } = await import('@segment/analytics-next');
    const loadSpy = jest
        .spyOn(AnalyticsBrowser.prototype, 'load')
        .mockResolvedValue([undefined, undefined] as never);

    const analytics = new Analytics();
    await analytics.init({
        trackingPolicy: TrackingPolicy.STRICT,
        meta: { newsroom: NEWSROOM },
        plausible: false,
        segment: {
            settings: {
                writeKey: 'wk_test',
            },
        },
    });

    analytics.setConsent({
        categories: [ConsentCategory.NECESSARY, ConsentCategory.FIRST_PARTY_ANALYTICS],
    });
    await new Promise((resolve) => {
        setTimeout(resolve, 50);
    });

    expect(loadSpy).toHaveBeenCalledTimes(1);
});

it('passes the pre-consent anonymous id into Segment once consent allows it', async () => {
    window.localStorage.clear();
    document.cookie = 'ajs_anonymous_id=; expires=Thu, 01 Jan 1970 00:00:00 GMT';
    const { AnalyticsBrowser } = await import('@segment/analytics-next');
    jest.spyOn(AnalyticsBrowser.prototype, 'load').mockResolvedValue([undefined, undefined] as never);
    jest.spyOn(getApiUrlModule, 'getApiUrl').mockReturnValue('https://a.prezly.test');
    global.navigator.sendBeacon = jest.fn(() => true);

    const analytics = new Analytics();
    await analytics.init({
        trackingPolicy: TrackingPolicy.NORMAL,
        meta: { newsroom: NEWSROOM },
        plausible: false,
        segment: {
            settings: {
                writeKey: 'wk_test',
            },
        },
    });

    await analytics.page();
    const beacon = (global.navigator.sendBeacon as jest.Mock).mock.calls.find(([url]) =>
        String(url).includes('/track/p'),
    );
    const body = JSON.parse(await readBlob(beacon[1] as Blob)) as { anonymousId: string };
    await new Promise((resolve) => {
        setTimeout(resolve, 50);
    });
    const setAnonymousId = jest
        .spyOn(analytics.segment!, 'setAnonymousId')
        .mockResolvedValue(undefined);

    analytics.setConsent({
        categories: [ConsentCategory.NECESSARY, ConsentCategory.THIRD_PARTY_COOKIES],
    });
    await new Promise((resolve) => {
        setTimeout(resolve, 50);
    });

    expect(setAnonymousId).toHaveBeenCalledWith(body.anonymousId);
});

it('keeps a returning visitor anonymous id when the banner calls back later', async () => {
    const savedId = '11111111-1111-4111-8111-111111111111';
    const { AnalyticsBrowser } = await import('@segment/analytics-next');
    jest.spyOn(AnalyticsBrowser.prototype, 'load').mockResolvedValue([undefined, undefined] as never);
    jest.spyOn(getApiUrlModule, 'getApiUrl').mockReturnValue('https://a.prezly.test');
    global.navigator.sendBeacon = jest.fn(() => true);
    window.localStorage.setItem('ajs_anonymous_id', savedId);
    document.cookie = `ajs_anonymous_id=${savedId}`;

    const analytics = new Analytics();
    await analytics.init({
        trackingPolicy: TrackingPolicy.NORMAL,
        meta: { newsroom: NEWSROOM },
        plausible: false,
        segment: {
            settings: {
                writeKey: 'wk_test',
            },
        },
    });

    await analytics.page();
    const beacon = (global.navigator.sendBeacon as jest.Mock).mock.calls.find(([url]) =>
        String(url).includes('/track/p'),
    );
    const body = JSON.parse(await readBlob(beacon[1] as Blob)) as { anonymousId: string };
    await new Promise((resolve) => {
        setTimeout(resolve, 50);
    });
    const setAnonymousId = jest
        .spyOn(analytics.segment!, 'setAnonymousId')
        .mockResolvedValue(undefined);

    analytics.setConsent({
        categories: [ConsentCategory.NECESSARY, ConsentCategory.THIRD_PARTY_COOKIES],
    });
    await new Promise((resolve) => {
        setTimeout(resolve, 50);
    });

    expect(body.anonymousId).toBe(savedId);
    expect(setAnonymousId).not.toHaveBeenCalled();
    window.localStorage.clear();
    document.cookie = 'ajs_anonymous_id=; expires=Thu, 01 Jan 1970 00:00:00 GMT';
});

it('sends nothing when Segment is turned off', async () => {
    jest.spyOn(getApiUrlModule, 'getApiUrl').mockReturnValue('https://a.prezly.test');
    global.navigator.sendBeacon = jest.fn();
    const sendBeacon = jest.spyOn(global.navigator, 'sendBeacon');

    const analytics = new Analytics();
    await analytics.init({
        trackingPolicy: TrackingPolicy.NORMAL,
        meta: { newsroom: NEWSROOM },
        plausible: false,
        segment: false,
        consent: {
            categories: [ConsentCategory.NECESSARY, ConsentCategory.FIRST_PARTY_ANALYTICS],
        },
    });

    await analytics.page();

    expect(prezlyBeaconCalls(sendBeacon)).toHaveLength(0);
});

import { Analytics } from './Analytics';
import * as getApiUrlModule from './lib/getApiUrl';
import { ConsentCategory, TrackingPolicy } from './types';

const NEWSROOM = '41e3a351-4808-4e13-9ea5-6970a6221538';

function mockBeacon() {
    jest.spyOn(getApiUrlModule, 'getApiUrl').mockReturnValue('https://a.prezly.test');
    global.navigator.sendBeacon = jest.fn(() => true);
    return jest.spyOn(global.navigator, 'sendBeacon');
}

async function initLive(
    trackingPolicy: TrackingPolicy,
    segment: false | { settings: { writeKey: string } } = { settings: { writeKey: '' } },
    consent?: { categories: ConsentCategory[] },
) {
    const analytics = new Analytics();

    await analytics.init({
        trackingPolicy,
        meta: { newsroom: NEWSROOM },
        plausible: false,
        segment,
        consent,
    });

    return analytics;
}

it('sends one page beacon for normal and does not store an anonymous id', async () => {
    const sendBeacon = mockBeacon();
    window.localStorage.clear();
    document.cookie = 'ajs_anonymous_id=; expires=Thu, 01 Jan 1970 00:00:00 GMT';

    const analytics = await initLive(TrackingPolicy.NORMAL);

    await analytics.page();

    const calls = sendBeacon.mock.calls.filter(([url]) => String(url).includes('/track/p'));
    expect(calls).toHaveLength(1);
    expect(calls[0][0]).toBe('https://a.prezly.test/track/p');
    const body = JSON.parse(
        await new Promise<string>((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(String(reader.result));
            reader.onerror = () => reject(reader.error);
            reader.readAsText(calls[0][1] as Blob);
        }),
    ) as { anonymousId: string; writeKey: string };
    expect(body.writeKey).toBe(NEWSROOM);
    expect(body.anonymousId.length).toBeGreaterThan(0);
    expect(window.localStorage.getItem('ajs_anonymous_id')).toBeNull();
    expect(document.cookie).not.toContain('ajs_anonymous_id');
});

it('sends no beacon for strict', async () => {
    const sendBeacon = mockBeacon();
    const analytics = await initLive(TrackingPolicy.STRICT);

    await Promise.race([
        analytics.page(),
        new Promise((resolve) => {
            setTimeout(resolve, 50);
        }),
    ]);

    expect(sendBeacon).not.toHaveBeenCalled();
});

it('sends no beacon when segment is off, even with consent', async () => {
    const sendBeacon = mockBeacon();
    const analytics = await initLive(TrackingPolicy.NORMAL, false, {
        categories: [ConsentCategory.NECESSARY, ConsentCategory.FIRST_PARTY_ANALYTICS],
    });

    await analytics.page();

    expect(sendBeacon).not.toHaveBeenCalled();
});

it('loads Segment once when third-party consent includes a write key', async () => {
    const { AnalyticsBrowser } = await import('@segment/analytics-next');
    const loadSpy = jest
        .spyOn(AnalyticsBrowser.prototype, 'load')
        .mockResolvedValue([undefined, undefined] as never);

    const analytics = await initLive(TrackingPolicy.NORMAL, { settings: { writeKey: 'wk_test' } });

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

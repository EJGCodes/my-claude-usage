// Times when Anthropic counted usage at a discount. Readings taken then are kept and marked, but left out of the
// habits baseline, since the bars filled more slowly than usual; forecasts still use the pace as it is

export type Promotion = {
    name: string;
    startsAt: number;
    endsAt: number;
    // What a unit of use counted as: 0.5 means usage counted half
    multiplier: number;
};

// The 2026 holiday offer: December 21, 11:00 am PT to January 3, 4:00 pm PT, usage counting half
export const KNOWN_PROMOTIONS: Promotion[] = [
    {
        name: "holiday-2026",
        startsAt: Date.parse("2026-12-21T19:00:00Z"),
        endsAt: Date.parse("2027-01-04T00:00:00Z"),
        multiplier: 0.5
    }
];

export function findPromotion(promotions: Promotion[], time: number): Promotion | null {
    let found: Promotion | null = null;

    for (let i = 0; i < promotions.length; i++) {
        if (time >= promotions[i]!.startsAt && time < promotions[i]!.endsAt) {
            found = promotions[i]!;
        }
    }

    return found;
}

/**
 * The two pins both /picks maps draw, as HTML: a home, numbered as its card is,
 * and one of the client's places, a star. One file so the OpenStreetMap map and
 * the Google map look alike, and so a fix to one reaches both.
 */

export const homePin = (n: number, selected: boolean, tone: 'pick' | 'result' = 'pick') =>
  `<span style="display:flex;align-items:center;justify-content:center;width:30px;height:30px;border-radius:9999px;` +
  `background:${selected ? '#0d0d0f' : tone === 'result' ? '#ffffff' : '#c5a572'};color:${selected ? '#c5a572' : '#0d0d0f'};` +
  `border:2px solid ${selected ? '#c5a572' : '#0d0d0f'};font:700 13px/1 Inter,Arial,sans-serif;` +
  `box-shadow:0 2px 6px rgba(0,0,0,.35);">${n}</span>`;

export const placePin = () =>
  `<span style="display:flex;align-items:center;justify-content:center;width:30px;height:30px;border-radius:9999px;` +
  `background:#0d0d0f;color:#c5a572;border:2px solid #fff;box-shadow:0 2px 6px rgba(0,0,0,.35);` +
  `font:16px/1 Arial,sans-serif;">&#9733;</span>`;

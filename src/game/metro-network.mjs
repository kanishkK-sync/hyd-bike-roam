import { project } from './geography.mjs';
const red = [
  ['Miyapur', 17.4965392, 78.3730252], ['JNTU College', 17.4986555, 78.3888661],
  ['KPHB Colony', 17.4938026, 78.4017651], ['Kukatpally', 17.4850883, 78.411638],
  ['Balanagar', 17.4768224, 78.4219645], ['Moosapet', 17.4719703, 78.4260361],
  ['Bharat Nagar', 17.4641604, 78.4300051], ['Erragadda', 17.4573276, 78.4334618],
  ['ESI Hospital', 17.4474042, 78.4383501], ['S. R. Nagar', 17.4417071, 78.4416081],
  ['Ameerpet', 17.4357214, 78.4447933], ['Panjagutta', 17.4286312, 78.4511322],
  ['Irrum Manzil', 17.4205559, 78.456101], ['Khairatabad', 17.4115319, 78.4608458],
  ['Lakdi-ka-pul', 17.4039063, 78.4650247], ['Assembly', 17.3981092, 78.4708176],
  ['Nampally', 17.3923995, 78.4701477], ['Gandhi Bhavan', 17.3861073, 78.4730995],
  ['Osmania Medical College', 17.3823471, 78.4811327], ['Mahatma Gandhi Bus Station', 17.3798572, 78.4862022],
  ['Malakpet', 17.3771888, 78.4939356], ['New Market', 17.3734268, 78.5031775],
  ['Musarambagh', 17.3710728, 78.5119483], ['Dilsukh Nagar', 17.3685518, 78.5257172],
  ['Chaitanyapuri', 17.368286, 78.5359409], ['Victoria Memorial', 17.3618537, 78.5439302],
  ['L. B. Nagar', 17.3498286, 78.5479138],
];
const blue = [
  ['Raidurg', 17.44218, 78.3771819], ['HITEC City', 17.4490055, 78.3831376],
  ['Durgam Cheruvu', 17.4429466, 78.3875721], ['Madhapur', 17.4372637, 78.4004257],
  ['Peddamma Gudi', 17.4306512, 78.4083721], ['Jubilee Hills Checkpost', 17.4281969, 78.4137145],
  ['Road No 5 Jubilee Hills', 17.4300489, 78.4232069], ['Yusufguda', 17.4351132, 78.4273216],
  ['Madhura Nagar', 17.4369652, 78.4390993], ['Ameerpet', 17.4352864, 78.4447834],
  ['Begumpet', 17.4375661, 78.4569341], ['Prakash Nagar', 17.4448889, 78.4658749],
  ['Rasoolpura', 17.443612, 78.4764053], ['Paradise', 17.4434668, 78.4862436],
  ['Parade Grounds', 17.4431943, 78.4974687], ['Secunderabad East', 17.4357184, 78.5054623],
  ['Mettuguda', 17.4355207, 78.5195754], ['Tarnaka', 17.4282965, 78.5284415],
  ['Habsiguda', 17.4201800, 78.540548], ['NGRI', 17.4148264, 78.5463345],
  ['Stadium', 17.4074002, 78.5542531], ['Uppal', 17.400161, 78.5601834],
  ['Nagole', 17.3907683, 78.5588222],
];
const green = [
  ['JBS', 17.4488181, 78.4964843], ['Parade Grounds', 17.4444775, 78.497584],
  ['Secunderabad West', 17.4338034, 78.4995181], ['Gandhi Hospital', 17.4255155, 78.501956],
  ['Musheerabad', 17.4178744, 78.4995051], ['RTC Cross Roads', 17.4070321, 78.4968023],
  ['Chikkadpally', 17.4003634, 78.4948964], ['Narayanaguda', 17.3943658, 78.4899578],
  ['Sultan Bazar', 17.3844473, 78.4840241], ['Mahatma Gandhi Bus Station', 17.3796948, 78.4858635],
];

export const metroStations = ([['red', red], ['blue', blue], ['green', green]])
  .flatMap(([line, stations]) => stations.map(([name, lat, lon]) => ({ name, line, point: project(lat, lon) })));


export function corridorAt(point) {
  let best = Infinity, line = 'red';
  for (const stations of [red, blue, green]) {
    for (let i = 1; i < stations.length; i++) {
      const a = project(stations[i-1][1], stations[i-1][2]);
      const b = project(stations[i][1], stations[i][2]);
      const dx=b[0]-a[0], dz=b[1]-a[1];
      const t=Math.max(0,Math.min(1,((point[0]-a[0])*dx+(point[1]-a[1])*dz)/(dx*dx+dz*dz)));
      const d=(point[0]-a[0]-t*dx)**2+(point[1]-a[1]-t*dz)**2;
      if(d<best) { best=d; line=stations===red?'red':stations===blue?'blue':'green'; }
    }
  }
  return line;
}

import {
  ArrowRight, BadgeCheck, BatteryFull, BellRing, CalendarDays, Check, CircleCheckBig,
  ClipboardCheck, ClipboardList, Ellipsis, MapPin, MessagesSquare, Mic,
  Monitor, Package, Route, Signal, Sparkles, Truck, Wifi, Wrench,
} from 'lucide-react';

type Props = {
  step: number;
  progress: number;
  playing: boolean;
  seek: (step: number, fraction: number, play: boolean) => void;
};

// The phone, playback controls and How it works all use the same chapter order.
export const steps = [
  {
    id: 'ask', icon: MessagesSquare, title: 'Tell us your goal',
    text: 'Describe what you need. Doneeo asks about your deadline, location and what you already have.',
    photo: 'talk', label: 'Your phone', status: 'Chat with Doneeo', action: 'See the plan',
  },
  {
    id: 'plan', icon: ClipboardList, title: 'We build the plan',
    text: 'Doneeo maps out the steps, people and equipment. You check and confirm the plan.',
    photo: 'review', label: 'Your phone', status: 'Your plan is ready', action: 'Confirm plan', result: 'Plan confirmed',
  },
  {
    id: 'approve', icon: ClipboardCheck, title: 'Approve the order',
    text: 'Compare available teams, timing and the full price. Approve the option that works for you.',
    photo: 'review', label: 'Your phone', status: 'Review your order', action: 'Approve order', result: 'Order approved',
  },
  {
    id: 'accept', icon: BellRing, title: 'The team accepts',
    text: 'Each helper or pro checks their role, tools and pay. Doneeo reserves the time when they accept.',
    photo: 'helper', label: 'Julie’s phone · Helper', status: 'New job offer', action: 'Accept job', result: 'Job accepted',
  },
  {
    id: 'track', icon: Route, title: 'Follow the work',
    text: 'Doneeo coordinates the team and equipment. See each step as it happens, from pickup to setup.',
    photo: 'work', label: 'Your phone', status: 'Live progress', action: 'Review the work',
  },
  {
    id: 'finish', icon: BadgeCheck, title: 'Confirm it’s done',
    text: 'Check the result against your plan. Confirm the work and get one itemized bill.',
    photo: 'ready', label: 'Your phone', status: 'Ready for review', action: 'Confirm completion', result: 'Job complete',
  },
] as const;

const plan = [
  { icon: Package, title: 'Pick up the desk', detail: 'Store to your home' },
  { icon: Wrench, title: 'Assemble the desk', detail: 'Bring an assembly kit' },
  { icon: Monitor, title: 'Set up your monitor', detail: 'Connect and test it' },
];
const updates = [
  ['9:05', 'Desk picked up'], ['9:35', 'Delivered to you'],
  ['10:20', 'Desk assembled'], ['10:45', 'Monitor tested'],
];
const clamp = (value: number) => Math.max(0, Math.min(1, value));
const reveal = (p: number, at: number) => {
  const opacity = 1 - (1 - clamp((p - at) / .13)) ** 3;
  return { opacity, transform: 'translateY(' + (1 - opacity) * 1.5 + 'cqw)' };
};

function Conversation({ p }: { p: number }) {
  return <div className="phone-chat">
    <div className="bubble">
      <div className="voice" aria-hidden="true">
        <Mic />{Array.from({length: 22}, (_, i) =>
          <i key={i} style={{ height: (25 + 75 * Math.abs(Math.sin(i * 1.6 + p * 20) * Math.cos(i * .42 + p * 7))) + '%' }} />
        )}
      </div>
      Can you set up my home office by Friday?
    </div>
    <div className="reply" style={reveal(p, .15)}>
      <b><Sparkles /> Doneeo</b>
      What’s already there, and what needs picking up?
    </div>
    <div className="bubble" style={reveal(p, .34)}>I have a monitor. My desk is ready at the store.</div>
  </div>;
}

function PlanScreen({ p }: { p: number }) {
  return <>
    <strong>Home office setup</strong>
    <div className="phone-card">
      {plan.map(({ icon: Icon, title, detail }, i) => (
        <div key={title} className="phone-row" style={reveal(p, i * .1)}>
          <i><Icon /></i><span><b>{title}</b><small>{detail}</small></span>
        </div>
      ))}
    </div>
    <div className="phone-row" style={reveal(p, .34)}>
      <Truck /><span><b>2 people · 2 hours</b><small>Van and tools included</small></span>
    </div>
  </>;
}

function Price() {
  return <div className="phone-bill">
    <span>Labour <b>$148</b></span>
    <span>Van &amp; tools <b>$36</b></span>
    <span>Total <b>$184 CAD</b></span>
  </div>;
}

function OrderScreen({ p }: { p: number }) {
  return <>
    <strong>Your selected team</strong>
    <span className="phone-time"><CalendarDays /> Friday · 9–11 AM</span>
    <div className="phone-card">
      <div className="phone-row" style={reveal(p, .02)}>
        <i className="samir" /><span><b>Samir</b><small>Desk pickup &amp; delivery</small></span>
      </div>
      <div className="phone-row" style={reveal(p, .11)}>
        <i className="julie" /><span><b>Julie</b><small>Assembly &amp; setup</small></span>
      </div>
    </div>
    <div style={reveal(p, .21)}><Price /></div>
  </>;
}

function OfferScreen({ p, complete }: { p: number; complete: boolean }) {
  return <>
    <span className="offer-tag"><BellRing /> {complete ? 'Time reserved' : 'Job offer for Julie'}</span>
    <strong>Home office setup</strong>
    <span className="phone-time"><CalendarDays /> Friday · 9–11 AM</span>
    <div className="phone-card" style={reveal(p, .09)}>
      <span><MapPin /> Rosemont, Montréal</span>
      <span><Monitor /> Desk &amp; monitor setup</span>
      <span><Wrench /> Bring your tool kit</span>
      <span><Truck /> Samir brings the desk</span>
    </div>
    <div className="phone-bill" style={reveal(p, .2)}>
      <span>Your pay <b>$74 CAD</b></span>
    </div>
  </>;
}

function TrackingScreen({ count }: { count: number }) {
  return <>
    <strong>{count === updates.length ? 'Setup finished' : 'Work in progress'}</strong>
    <div className="phone-card">
      {updates.map(([time, text], i) => {
        const done = i < count;
        return <div key={time} className={done ? 'phone-row checked' : 'phone-row'}>
          <i>{done && <Check />}</i><span><small>{time}</small><b>{text}</b></span>
        </div>;
      })}
    </div>
  </>;
}

function CompletionScreen({ complete }: { complete: boolean }) {
  return <>
    <strong>{complete ? 'Your final bill' : 'Ready for work'}</strong>
    <div className="phone-card">
      {updates.slice(1).map(([time, text]) => <span key={time}><CircleCheckBig />{text}</span>)}
    </div>
    <Price />
  </>;
}

export function HomeOfficeMotion({ step, progress, playing, seek }: Props) {
  const chapter = steps[step];
  const { id, photo, label, status } = chapter;
  const count = id === 'track' ? updates.filter((_, i) => progress >= .03 + i * .18).length : 0;
  const tracking = id === 'track' && count < updates.length;
  const action = tracking ? 'Track progress' : chapter.action;
  const time = id === 'track' ? updates[count - 1]?.[0] ?? '9:00' : id === 'finish' ? '10:49' : '9:41';
  const result = 'result' in chapter ? chapter.result : undefined;
  const complete = Boolean(result) && progress >= .68;
  const p = playing ? progress : Math.max(.55, progress);
  const elapsed = (step + progress) * Math.PI / steps.length;
  const transform = `perspective(135cqw) rotateY(${6 + Math.cos(elapsed * 6) * 2}deg) rotateZ(${-3.6 + Math.sin(elapsed * 4)}deg) translateY(${Math.sin(elapsed * 8) * .48}cqw)`;
  const StatusIcon = complete ? CircleCheckBig : chapter.icon;

  // All interactions only move the sample clock. A manually paused demo stays paused.
  function advance() {
    if (tracking || (result && !complete)) seek(step, .78, playing);
    else seek((step + 1) % steps.length, playing ? .04 : .59, playing);
  }

  return (
    <div className="scene phone" role="group" aria-label={label + ' · ' + chapter.title}>
      <div className="aura" />
      <div className="portrait" aria-hidden="true">
        {['talk', 'review', 'helper', 'work', 'ready'].map(image =>
          <div key={image} className={'phone-shot ' + image} style={{opacity: photo === image ? 1 : 0}} />
        )}
      </div>
      <svg className="streak" viewBox="0 0 60 65" stroke="currentColor" strokeLinecap="round" strokeWidth="6" aria-hidden="true">
        <path d="M6 22L12 5 M23 33L43 19 M27 49L49 51" />
      </svg>
      <div className="device" style={{transform}}>
        <div className="screen">
          <div className="status" aria-hidden="true">
            <b>{time}</b>
            <i /><span><Signal /><Wifi /><BatteryFull /></span>
          </div>
          <div className="phonebrand">
            <img src="/images/doneeo-logo.png" alt="" /><Ellipsis />
          </div>
          <div key={id} className={'phone-page page-' + id} style={reveal(p, -.04)}>
            {id === 'ask' && <Conversation p={p} />}
            {id === 'plan' && <PlanScreen p={p} />}
            {id === 'approve' && <OrderScreen p={p} />}
            {id === 'accept' && <OfferScreen p={p} complete={complete} />}
            {id === 'track' && <TrackingScreen count={count} />}
            {id === 'finish' && <CompletionScreen complete={complete} />}
          </div>
          <button type="button" className={'phone-action' + (complete ? ' confirmed' : '')}
            aria-label={'Demo · ' + (complete ? result + ' · Next' : action)}
            onClick={advance}
            style={{transform: 'scale(' + (1 - .055 * Math.sin(Math.PI * clamp((progress - .625) / .11))) + ')'}}>
            {complete ? <><Check />{result}{!playing && <ArrowRight />}</> : <>{action}<ArrowRight /></>}
          </button>
          <div className="bar" />
        </div>
      </div>
      <div className="flag" key={id} style={reveal(p, -.02)}>
        <span className="flagIcon"><StatusIcon /></span>
        <div><small>{label}</small><b>{complete ? result : status}</b></div>
      </div>
    </div>
  );
}

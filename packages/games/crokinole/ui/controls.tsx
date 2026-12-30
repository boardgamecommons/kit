import { Button } from '@base-ui/react/button';
import type { ComponentProps } from 'react';
import { Over } from './aim.tsx';

export function Controls(props: ComponentProps<typeof Over>) {
  const { skip, rail, height, width } = props.scene;
  const position = { left: `${100 * (rail.x + rail.w / 2) / width}%`, top: `${100 * (rail.y + rail.h / 2) / height}%` };
  return <>
    <Over {...props} />
    {skip && <Button className="skip-replay" style={position} onClick={skip}>Skip replay</Button>}
  </>;
}

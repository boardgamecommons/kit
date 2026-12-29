import { Button } from '@base-ui/react/button';
import type { ComponentProps } from 'react';
import { Over } from './aim.tsx';

export function Controls(props: ComponentProps<typeof Over>) {
  const { skip } = props.scene;
  return <>
    <Over {...props} />
    {skip && <Button className="skip-replay" onClick={skip}>Skip replay</Button>}
  </>;
}

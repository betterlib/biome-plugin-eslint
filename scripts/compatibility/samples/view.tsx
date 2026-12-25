import React, { FC, useState } from 'react'

type Props = { items: any[]; onSelect?: Function; render: <T extends unknown>(value: T) => JSX.Element }

export const View: FC<Props> = ({ items, onSelect, render }) => {
  const [open, setOpen] = useState<boolean>(false)
  const unused: Array<string> = []
  return <div onClick={() => { setOpen(!open), onSelect!(items as any) }}>{items!.map((x) => render<any>(x))}</div>
}

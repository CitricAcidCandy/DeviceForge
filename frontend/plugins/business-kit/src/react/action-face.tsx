import type { ReactNode } from 'react';

/** 宿主按钮和独立挂载的紧凑按钮共用轮廓、图标槽与文字结构。 */
export function actionFace(shape: 'pill' | 'link' | 'stub' | 'leaf', icon: ReactNode, caption: ReactNode, symbol = icon) {
  return {
    'data-shape': (shape === 'link' || shape === 'stub') && !icon ? 'pill' : shape,
    children: <>
      {symbol && <span aria-hidden className="studio-action-symbol">{symbol}</span>}
      <span>{caption}</span>
    </>,
  };
}

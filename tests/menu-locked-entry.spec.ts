import { render, fireEvent } from '@testing-library/react';
import { MenuSurface } from '../src/app/components/ui/menu';

test('locked entry is reachable but cannot be activated via keyboard', () => {
  let anchor = document.createElement('div');
  const onClose = jest.fn();
  const handleClick = jest.fn();

  const { getByRole } = render(
    <div ref={(el) => (anchor = el as HTMLDivElement)}>
      <MenuSurface anchor={anchor} open={true} onClose={onClose} lockedItems="reachable">
        <div role="menuitem" aria-disabled="true" onClick={handleClick} style={{ outline: 'none' }}>
          Locked
        </div>
        <div role="menuitem" onClick={handleClick} style={{ outline: 'none' }}>
          Enabled
        </div>
      </MenuSurface>
    </div>,
  );

  const locked = getByRole('menuitem', { name: /Locked/i });

  // Focus the locked item
  locked.focus();
  // Press Enter – should not trigger click
  fireEvent.keyDown(locked, { key: 'Enter', code: 'Enter' });
  expect(handleClick).not.toHaveBeenCalled();
  expect(onClose).not.toHaveBeenCalled();

  // Try clicking the locked item – should not trigger click
  fireEvent.click(locked);
  expect(handleClick).not.toHaveBeenCalled();
  expect(onClose).not.toHaveBeenCalled();});

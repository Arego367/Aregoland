/**
 * 7166: a row that saves its file when tapped (a file in a chat, in a saved report),
 * and what became of it directly beneath. A browser follows the link itself.
 */
import type { ReactNode } from 'react';
import FileSaveResult from '@/app/components/FileSaveResult';
import { useFileSaves } from '@/app/lib/save-file';

interface FileLinkProps {
  url: string;
  name: string | undefined;
  /** The row's look. */
  className: string;
  /** Where the sentence stands beneath the row. */
  resultClassName: string;
  children: ReactNode;
}

export default function FileLink({ url, name, className, resultClassName, children }: FileLinkProps) {
  const saves = useFileSaves();
  return (
    <div>
      <a href={url} download={name ?? ''} onClick={saves.link(url)} className={className}>
        {children}
      </a>
      <FileSaveResult save={saves.at(url)} className={resultClassName} ownSurface />
    </div>
  );
}

import React from "react"

import { BiCheckShield, BiUpload } from "react-icons/bi"
import { Button } from "@/components/ui/button"

interface UploadFileProps {
  handleFileUpload: React.ChangeEventHandler<HTMLInputElement>
  handleValidatedFileUpload?: React.ChangeEventHandler<HTMLInputElement>
  // The "Import with validation" button, which gets focus back when the report closes.
  validateButtonRef?: React.Ref<HTMLButtonElement>
}

export default function UploadFile({
  handleFileUpload,
  handleValidatedFileUpload,
  validateButtonRef,
}: UploadFileProps) {
  const fileInputRef = React.useRef<HTMLInputElement | null>(null)
  const validatedInputRef = React.useRef<HTMLInputElement | null>(null)

  const onButtonClick = () => {
    if (fileInputRef.current) {
      fileInputRef.current.click()
    }
  }

  return (
    <>
      <div className="mb-2">
        <input type="file" accept=".zip" ref={fileInputRef} hidden onChange={handleFileUpload} />
        <Button variant={"outline"} className="w-[30vh]" onClick={onButtonClick}>
          <BiUpload /> Upload GTFS Zip File
        </Button>
      </div>
      {handleValidatedFileUpload && (
        <div className="mb-2">
          <input
            type="file"
            accept=".zip"
            ref={validatedInputRef}
            hidden
            onChange={handleValidatedFileUpload}
            data-testid="validated-upload-input"
          />
          <Button
            ref={validateButtonRef}
            variant={"outline"}
            className="w-[30vh]"
            onClick={() => validatedInputRef.current?.click()}
            title="Check the feed against the GTFS rules first, then choose whether to import it"
          >
            <BiCheckShield aria-hidden="true" /> Import with validation
          </Button>
        </div>
      )}
    </>
  )
}

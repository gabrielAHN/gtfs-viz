import React from "react"

import { BiUpload } from "react-icons/bi"
import { Button } from "@/components/ui/button"

interface UploadFileProps {
  handleFileUpload: React.ChangeEventHandler<HTMLInputElement>
  // The upload button, which gets focus back when the validation report closes.
  uploadButtonRef?: React.Ref<HTMLButtonElement>
}

export default function UploadFile({ handleFileUpload, uploadButtonRef }: UploadFileProps) {
  const fileInputRef = React.useRef<HTMLInputElement | null>(null)

  const onButtonClick = () => {
    if (fileInputRef.current) {
      fileInputRef.current.click()
    }
  }

  return (
    <>
      <div className="mb-2">
        <input type="file" accept=".zip" ref={fileInputRef} hidden onChange={handleFileUpload} />
        <Button
          ref={uploadButtonRef}
          variant={"outline"}
          className="w-[30vh]"
          onClick={onButtonClick}
        >
          <BiUpload /> Upload GTFS Zip File
        </Button>
      </div>
    </>
  )
}

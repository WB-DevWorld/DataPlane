"use client"
import { useParams } from "next/navigation"
import { Note } from "@/parts/basic"
import { Editor } from "@/parts/bench/editor"

export default function List() {
  const { id } = useParams<{ id: string }>()
  return /^[1-9]\d{0,14}$/.test(id) ? <Editor key={id} id={Number(id)} /> : <Note>There is no such list.</Note>
}

import { Module } from "@medusajs/framework/utils"
import ImageraService from "./service"

export const IMAGERA = "imagera"

export default Module(IMAGERA, { service: ImageraService })
